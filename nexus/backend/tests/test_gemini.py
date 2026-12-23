"""Gemini as the model of the agents. Google's own client library talks to a local stand-in server here,
so the requests that would go out are checked. The real API and the quality of answers are not."""
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from test_agents import live                             # noqa: F401
from test_backend import engine, settings                # noqa: F401  (also sets the import path)
from agents import DeviceAgents
from gemini import Gemini
from machines import MachineAgents
from settings import agent_access

THOUGHT = {"type": "thought", "signature": "c2lnbmVkLXRob3VnaHQ="}


def said(text, status="completed"):
    return {"status": status, "steps": [{"type": "model_output", "content": [{"type": "text", "text": text}]}]}


def calls(*named, status="requires_action"):
    return {"status": status, "steps": [THOUGHT, *[{"type": "function_call", "id": f"c{i}", "name": n, "arguments": a} for i, (n, a) in enumerate(named)]]}


@pytest.fixture
def google(live):     # noqa: F811
    """Returns a function: give it the replies, get the agents and the list of requests that arrive."""
    servers = []

    def start(*replies):
        requests, queue = [], list(replies)

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                requests.append({"path": self.path, "key": self.headers["x-goog-api-key"], **body})
                reply = queue.pop(0) if len(queue) > 1 else queue[0]
                code = reply.get("code", 200)
                out = json.dumps({"error": {"code": code, "message": "secret detail"}} if code != 200 else
                                 {"id": "i1", "object": "interaction", "model": body["model"], "created": "2026-01-01T00:00:00Z", "updated": "2026-01-01T00:00:00Z", **reply}).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        servers.append(server)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        live.settings.agent_model = "gemini-helium"
        client = Gemini("test-key", base_url=f"http://127.0.0.1:{server.server_port}", retry_options={"attempts": 1})
        return DeviceAgents(live, client=client), requests

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def test_gemini_runs_the_tool_loop_and_gets_its_own_steps_back_unchanged(google):
    agents, requests = google(calls(("search_knowledge", {"query": "zero offset boot"}), ("inspect_device", {"device_id": "nonsense"})),
                              calls(("propose_work_order", {"title": "Check the zero point", "priority": "LOW", "reason": "Offset."})),
                              said("Zero point suspect [acs712/zero-offset-at-boot]."))
    out = agents.ask("acs712", "Why is current high?", [{"role": "user", "text": "Hi"}, {"role": "assistant", "text": "Hello"}])
    assert (out["mode"], out["model"], out["answer"]) == ("GEMINI", "gemini-helium", "Zero point suspect [acs712/zero-offset-at-boot].")
    assert [c["ref"] for c in out["citations"]] == ["acs712/zero-offset-at-boot"] and out["proposals"] and agents.store.work_orders() == []
    assert agents.overview()["mode"] == "GEMINI"

    first, second, third = requests
    assert first["path"].endswith("/interactions") and first["key"] == "test-key" and first["store"] is False
    assert "maintenance agent" in first["system_instruction"] and "additionalProperties" not in json.dumps(first["tools"])
    assert first["generation_config"] == {"max_output_tokens": 8000, "thinking_level": "medium", "tool_choice": "auto"}
    assert [s["type"] for s in first["input"]] == ["user_input", "model_output", "user_input"]
    assert second["input"][:3] == first["input"] and third["input"][:len(second["input"])] == second["input"]      # append-only
    thought, call_a, call_b, result_a, result_b = second["input"][3:]
    assert thought == THOUGHT and call_a["arguments"] == {"query": "zero offset boot"}
    assert [(r["type"], r["call_id"], r["name"], r["is_error"]) for r in (result_a, result_b)] == [
        ("function_result", "c0", "search_knowledge", False), ("function_result", "c1", "inspect_device", True)]
    assert "acs712/zero-offset-at-boot" in result_a["result"][0]["text"]


def test_the_machine_agents_use_gemini_too(google):
    agents, requests = google(said("Fine."))
    out = MachineAgents(agents).ask("PUMP-301", "Is it fine?", part="seal")
    assert (out["mode"], out["answer"]) == ("GEMINI", "Fine.") and len(requests) == 1


def test_a_cut_off_tool_call_is_not_run_and_a_cut_off_answer_says_so(google):
    agents, requests = google(calls(("maintenance_history", {}), status="incomplete"))
    out = agents.ask("esp32", "Is it fine?")
    assert out["mode"] == "RULES" and "Gemini did not produce an answer" in out["notice"] and len(requests) == 1
    agents, _ = google(said("Half an ans", status="incomplete"))
    assert "length limit" in agents.ask("esp32", "Is it fine?")["notice"]


@pytest.mark.parametrize("code", [400, 403, 429, 500])
def test_errors_fall_back_to_rules_without_revealing_details(google, code):
    agents, _ = google({"code": code})
    out = agents.ask("esp32", "Why are lines rejected?")
    assert out["mode"] == "RULES" and "Gemini could not be reached" in out["notice"] and out["citations"]
    assert str(code) in agents.engine.errors[-1]["error"] and "secret" not in str(agents.engine.errors) + str(out)


@pytest.mark.parametrize("claude, gemini, model, expected", [
    ("", "", "", ("", "claude-opus-5-6")),
    ("c", "", "", ("c", "claude-opus-5-6")),
    ("", "g", "", ("g", "gemini-helium")),
    ("", "g", "claude-opus-5-6", ("g", "gemini-helium")),        # left over from an older .env
    ("c", "", "gemini-helium", ("c", "claude-opus-5-6")),
    ("c", "g", "", ("c", "claude-opus-5-6")),
    ("c", "g", "gemini-4-neon", ("g", "gemini-4-neon")),
    ("c", "g", "claude-sonnet-5-6", ("c", "claude-sonnet-5-6")),
])
def test_the_key_and_the_model_always_belong_together(claude, gemini, model, expected):
    assert agent_access(claude, gemini, model) == expected


@pytest.mark.parametrize("model, library", [("gemini-helium", "google.genai"), ("claude-opus-5-6", "anthropic")])
def test_a_missing_library_does_not_stop_the_server(live, monkeypatch, model, library):     # noqa: F811
    for name in {library, library.split(".")[0]}:
        monkeypatch.setitem(sys.modules, name, None)
    live.settings.agent_key, live.settings.agent_model = "k", model
    out = DeviceAgents(live).ask("esp32", "Is it fine?")
    assert out["mode"] == "RULES" and "is not installed" in out["notice"]

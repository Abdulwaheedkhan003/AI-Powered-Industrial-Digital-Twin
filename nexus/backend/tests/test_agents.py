"""Device agents. Claude is replaced by a scripted stand-in: these tests prove the tool loop,
the boundaries and the fallbacks, not the quality of real answers."""
import copy
import json
import re
import time
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient

from test_backend import LINE, connect, engine, feed, settings, token   # noqa: F401  (also sets the import path)
from agents import MAX_STEPS, DeviceAgents
from main import DIST, create_app

ELECTRONICS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "three" / "electronics.ts"


def text(value, stop="end_turn"):
    return NS(stop_reason=stop, content=[NS(type="text", text=value)])


def call(name, **args):
    return NS(stop_reason="tool_use", content=[NS(type="thinking", thinking="", signature="s"),
                                               NS(type="tool_use", id=f"t-{name}", name=name, input=args)])


class FakeClaude:
    def __init__(self, *replies):
        self.replies, self.requests, self.messages = list(replies), [], self

    def create(self, **request):
        self.requests.append({**request, "messages": copy.deepcopy(request["messages"])})
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(reply, Exception):
            raise reply
        return reply


@pytest.fixture
def live(engine):     # noqa: F811
    connect(engine)
    feed(engine, 20)
    return engine


def levels(state):
    return {c["title"]: c["level"] for c in state["checks"]}


def test_catalogue_3d_models_and_knowledge_belong_together(engine):   # noqa: F811
    agents, source = DeviceAgents(engine), ELECTRONICS.read_text(encoding="utf-8")
    shared = set(re.findall(r"\bp\('(\w+)'", source.split("const comparatorParts")[1].split("return device(")[0]))
    sections = dict(re.findall(r"return device\('(\w+)'(.*?)(?=return device\('|\Z)", source, flags=re.S))
    channels = {c["key"] for c in engine.channels("MOTOR-001")}
    assert set(sections) == set(agents.devices)
    for device_id, body in sections.items():
        d = agents.devices[device_id]
        drawn = set(re.findall(r"\bp\('(\w+)'", body.split("const comparatorParts")[0]))
        assert drawn | (shared if "...comparatorParts(" in body else set()) == set(d["parts"]), device_id
        refs = {s["ref"] for s in agents.knowledge[device_id].sections}
        assert {c["ref"] for c in d["design_checks"]} <= refs, device_id
        assert all(s["source"] for s in agents.knowledge[device_id].sections), device_id
        assert set(d["channels"]) <= channels
        assert all(agents.knowledge[device_id].search(q) for q in d["questions"]), device_id


@pytest.mark.parametrize("device_id, question, expected", [
    ("acs712", "Current is wrong after I restarted while the motor was running", "acs712/zero-offset-at-boot"),
    ("ds18b20", "Why does it show 85 degrees?", "ds18b20/reading-of-85-degrees"),
    ("a3144", "speed jumps in steps of 30 rpm", "a3144/speed-resolution"),
    ("mq5", "can I use this as a gas alarm for safety", "mq5/safety-limits"),
    ("tfluna", "can it measure vibration", "tfluna/what-it-can-and-cannot-measure"),
    ("buzzer", "buzzer sounds all the time after start-up", "buzzer/active-level"),
])
def test_retrieval_finds_the_right_section_of_its_own_device(engine, device_id, question, expected):   # noqa: F811
    hits = DeviceAgents(engine).knowledge[device_id].search(question)
    assert expected in [h["ref"] for h in hits[:3]]
    assert all(h["ref"].startswith(device_id + "/") for h in hits)
    assert DeviceAgents(engine).knowledge[device_id].search("zxqv") == []


def test_health_checks_separate_measured_generated_missing_and_switched_off(live):
    agents = DeviceAgents(live)
    assert agents.inspect("ds18b20")["status"] == "OK"
    assert agents.inspect("a3144")["status"] == "OK" and "not reported" in str(agents.inspect("a3144")["checks"])
    live.link.capabilities = {"rpm": "0", "lidar": "1", "ldr_adc": "0"}
    assert agents.inspect("a3144")["status"] == "SWITCHED OFF"
    assert agents.inspect("tfluna")["status"] == "FAULT"               # fitted, but no valid value
    assert agents.inspect("ldr")["status"] == "OK"                     # its optional half is off, which is no fault

    feed(live, 1, LINE.replace("30.25", "-127.00"), start=time.time())
    state = agents.inspect("ds18b20")
    assert state["status"] == "FAULT" and state["readings"][0]["value"] is None

    live.generated = True
    state = agents.inspect("ds18b20")
    assert (state["status"], state["data_source"]) == ("GENERATED", "GENERATED") and "fault" not in levels(state).values()
    live.generated, live.state["MOTOR-001"]["freshness"] = False, "OFFLINE"
    assert agents.inspect("ds18b20")["status"] == "NO DATA"


def test_without_a_key_the_answer_is_rule_based_cited_and_labelled(live):
    feed(live, 1, LINE.replace("30.25", "-127.00"), start=time.time())
    answer = DeviceAgents(live).ask("ds18b20", "The sensor is missing, what should I check?")
    assert answer["mode"] == "RULES" and "without a language model" in answer["notice"]
    assert "ds18b20/missing-sensor" in [c["ref"] for c in answer["citations"]]
    assert answer["proposals"] and live.store.work_orders() == []      # proposed, not created


def test_tool_loop_is_append_only_cites_only_retrieved_sources_and_writes_nothing(live):
    claude = FakeClaude(call("search_knowledge", query="zero offset boot"),
                        call("inspect_device", device_id="ds18b20", query="probe contact"),
                        call("propose_work_order", title="Check the zero point", priority="LOW", reason="Offset after reset."),
                        call("signal_statistics", channel="nonsense", minutes=5),
                        text("Zero point suspect [acs712/zero-offset-at-boot], see [ds18b20/probe-contact] and [acs712/invented]."))
    history = [{"role": "assistant", "text": "stray"}, {"role": "user", "text": "Hi"}, {"role": "assistant", "text": "Hello"}]
    out = DeviceAgents(live, client=claude).ask("acs712", "Why is current high?", history)
    assert out["mode"] == "CLAUDE" and [c["ref"] for c in out["citations"]] == ["acs712/zero-offset-at-boot", "ds18b20/probe-contact"]
    assert "acs712/invented" in out["notice"]
    assert out["proposals"] == [{"title": "[ACS712ELC-05B] Check the zero point", "priority": "LOW", "reason": "Offset after reset."}]
    assert live.store.work_orders() == []

    first, last = claude.requests[0], claude.requests[-1]
    assert [m["role"] for m in first["messages"]] == ["user", "assistant", "user"]
    for earlier, later in zip(claude.requests, claude.requests[1:]):
        assert later["messages"][:len(earlier["messages"])] == earlier["messages"]
        assert (later["system"], later["tools"]) == (earlier["system"], earlier["tools"])
    assert last["messages"][3]["content"][0].type == "thinking"        # returned unmodified
    assert not {"temperature", "top_p", "top_k"} & set(first)
    assert json.dumps(first["tools"])


def test_a_model_that_keeps_calling_tools_is_stopped(live):
    claude = FakeClaude(call("maintenance_history"))
    out = DeviceAgents(live, client=claude).ask("esp32", "Is it fine?")
    assert len(claude.requests) == MAX_STEPS and out["mode"] == "RULES"
    assert [r["tool_choice"]["type"] for r in claude.requests] == ["auto"] * (MAX_STEPS - 1) + ["none"]


@pytest.mark.parametrize("reply, reason", [(text("", "refusal"), "declined"), (RuntimeError("secret detail"), "could not be reached"), (text(""), "did not produce")])
def test_model_failures_fall_back_to_rules_and_say_so(live, reply, reason):
    out = DeviceAgents(live, client=FakeClaude(reply)).ask("esp32", "Why are lines rejected?")
    assert out["mode"] == "RULES" and reason in out["notice"] and "secret" not in out["notice"]
    assert out["citations"] and live.errors and "secret" not in str(live.errors)      # shown publicly by /api/health


def test_paid_answers_are_limited_per_hour(live):
    live.settings.agent_hourly_limit = 1
    agents = DeviceAgents(live, client=FakeClaude(text("ok")))
    assert agents.ask("esp32", "Is it fine?")["mode"] == "CLAUDE"
    assert "limit of 1" in agents.ask("esp32", "Is it fine?")["notice"]


def test_a_long_history_is_cut_and_still_starts_with_the_user(live):
    claude = FakeClaude(text("ok"))
    history = [{"role": r, "text": f"{i} " + "x" * 7000} for i in range(6) for r in ("user", "assistant")]
    DeviceAgents(live, client=claude).ask("esp32", "Is it fine?", history)
    sent = claude.requests[0]["messages"][:-1]
    assert sent[0]["role"] == "user" and sent[-1]["content"].startswith("5 ") and sum(len(m["content"]) for m in sent) <= 24000


def test_every_tool_returns_json(live):
    agents = DeviceAgents(live)
    args = {"search_knowledge": {"query": "noise"}, "inspect_device": {"device_id": "esp32"}, "maintenance_history": {}, "motor_diagnosis": {},
            "signal_statistics": {"channel": "temperature_c", "minutes": 10}, "propose_work_order": {"title": "abc", "priority": "LOW", "reason": "r"}}
    live.create_work_order("t", "MOTOR-001", "Old order")
    d = agents.devices["acs712"]
    assert {t["name"] for t in agents._tools(d)} == set(args)
    for name, a in args.items():
        assert json.dumps(agents._run_tool(d, name, a, {}, []))
    assert agents._run_tool(d, "signal_statistics", args["signal_statistics"], {}, [])["measured"]["samples"] == 20


def test_api_lists_devices_and_guards_the_agent(settings, tmp_path):     # noqa: F811
    with TestClient(create_app(settings, run_loop=False, raw_export_dir=tmp_path / "raw")) as client:
        listing = client.get("/api/devices").json()
        assert listing["mode"] == "RULES" and len(listing["devices"]) == 9
        assert all(d["state"]["status"] == "NO DATA" for d in listing["devices"])
        url, op = "/api/devices/mq5/agent", token(client, "operator")
        assert client.post(url, json={"question": "Is it safe?"}).status_code == 401
        assert client.post(url, json={"question": "x" * 1001}, headers=op).status_code == 422
        assert client.post(url, json={"question": "hello", "history": [{"role": "system", "text": "x"}]}, headers=op).status_code == 422
        assert client.post("/api/devices/nope/agent", json={"question": "hello"}, headers=op).status_code == 404
        assert client.post(url, json={"question": "Is it safe as a gas alarm?"}, headers=op).json()["citations"]


def test_on_an_open_deployment_only_signed_in_people_use_claude(settings, tmp_path):     # noqa: F811
    settings.open_access = True
    app = create_app(settings, run_loop=False, raw_export_dir=tmp_path / "raw")
    app.state.agents.client = app.state.machine_agents.client = FakeClaude(text("ok"))
    with TestClient(app) as client:
        for url in ("/api/devices/esp32/agent", "/api/machines/PUMP-301/agent"):
            anonymous = client.post(url, json={"question": "Is it fine?"}).json()
            assert anonymous["mode"] == "RULES" and "Sign in" in anonymous["notice"]
            assert client.post(url, json={"question": "Is it fine?"}, headers=token(client, "operator")).json()["mode"] == "CLAUDE"


def test_the_web_app_route_serves_nothing_outside_its_folder(settings, tmp_path):     # noqa: F811
    if not DIST.exists():
        pytest.skip("the web app is not built")
    with TestClient(create_app(settings, run_loop=False, raw_export_dir=tmp_path / "raw")) as client:
        home = client.get("/").text
        for path in ("/..%2Fpackage.json", "/..%2F..%2FREADME.md", "/..%5C..%5CREADME.md", "/app/devices"):
            assert client.get(path).text == home, path

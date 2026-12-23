"""Lets the agents use Gemini through the one call of the Anthropic client that they make.

agents.py keeps a single tool loop. This class translates its request for Google's Interactions
API and translates the reply back. `store=False` asks Google not to keep the request for later
turns, so the whole conversation is sent each time, including the model's thought steps unchanged.
"""
from types import SimpleNamespace


def _text(kind, text):
    return {"type": kind, "content": [{"type": "text", "text": text}]}


class Gemini:
    def __init__(self, key, **http_options):
        from google import genai
        self.client = genai.Client(api_key=key, http_options={"timeout": 60_000, "retry_options": {"attempts": 2}, **http_options})
        self.messages = self          # so that client.messages.create(...) works as with Anthropic

    def create(self, *, model, max_tokens, system, tools, messages, tool_choice, output_config, **_):
        reply = self.client.interactions.create(
            model=model, store=False, system_instruction=system, input=self._steps(messages),
            tools=[{"type": "function", "name": t["name"], "description": t["description"],
                    "parameters": {k: v for k, v in t["input_schema"].items() if k != "additionalProperties"}} for t in tools],
            generation_config={"max_output_tokens": max_tokens, "thinking_level": output_config["effort"], "tool_choice": tool_choice["type"]})
        content = [self._block(s) for s in reply.steps or []]
        if reply.status == "incomplete":             # out of tokens: a tool call may be cut off, so it is not run
            stop = "max_tokens"
        else:
            stop = "tool_use" if any(b.type == "tool_use" for b in content) else "end_turn"
        return SimpleNamespace(stop_reason=stop, content=content)

    @staticmethod
    def _steps(messages):
        steps, names = [], {}
        for m in messages:
            if isinstance(m["content"], str):
                steps.append(_text("user_input" if m["role"] == "user" else "model_output", m["content"]))
            elif m["role"] == "assistant":
                steps += [b.step for b in m["content"]]
                names.update({b.id: b.name for b in m["content"] if b.type == "tool_use"})
            else:
                steps += [{"type": "function_result", "call_id": r["tool_use_id"], "name": names[r["tool_use_id"]], "is_error": r["is_error"],
                           "result": [{"type": "text", "text": r["content"]}]} for r in m["content"]]
        return steps

    @staticmethod
    def _block(step):
        raw = step.model_dump()                      # returned to Gemini exactly as received
        if step.type == "function_call":
            return SimpleNamespace(type="tool_use", id=step.id, name=step.name, input=step.arguments, step=raw)
        if step.type == "model_output":
            return SimpleNamespace(type="text", text="".join(c.text or "" for c in step.content or [] if c.type == "text"), step=raw)
        return SimpleNamespace(type=step.type, step=raw)

"""Bound stale tool payloads without losing dialogue or financial provenance."""
import json
from livekit.agents.llm import ChatContext, FunctionCall, FunctionCallOutput
from app.services.notebook import turn_context


def test_compaction_keeps_dialogue_recent_tool_pairs_and_current_review():
    chat = ChatContext()
    chat.add_message(role="system", content="Financial authorization rules")
    for index in range(6):
        chat.add_message(role="user", content=f"user turn {index}", id=f"user-{index}")
        chat.items.extend([
            FunctionCall(call_id=f"call-{index}", name="notebook_context", arguments="{}"),
            FunctionCallOutput(call_id=f"call-{index}", name="notebook_context",
                               output=json.dumps({"old_snapshot": "x" * 4000}), is_error=False),
        ])
        chat.add_message(role="assistant", content=f"answer {index}")
    before = sum(len(item.model_dump_json()) for item in chat.items)
    current = {"turnId": "new-turn", "draft": {"id": "draft", "revision": 2},
               "offeredReview": {"id": "review", "revision": 2}}
    turn_context(chat, {"context": current})
    assert sum(len(item.model_dump_json()) for item in chat.items) < before * 0.6
    assert len([item for item in chat.items if item.type == "message" and item.role == "user"]) == 6
    calls = {item.call_id for item in chat.items if item.type == "function_call"}
    outputs = {item.call_id for item in chat.items if item.type == "function_call_output"}
    assert calls == outputs == {"call-4", "call-5"}
    state = next(item for item in chat.items if item.id == "sakshi-state")
    assert json.loads(state.text_content.split("\n", 1)[1]) == current
    turn_context(chat, {"context": {**current, "turnId": "next-turn"}})
    assert sum(item.id == "sakshi-state" for item in chat.items) == 1

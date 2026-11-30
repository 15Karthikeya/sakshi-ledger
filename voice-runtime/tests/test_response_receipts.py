"""Native lifecycle provenance, using local fakes and no provider calls."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
import pytest

from app.services.notebook import NotebookBridge, install_response_receipts, install_notebook_rpc


def test_provider_call_ids_are_normalized_without_losing_native_correlation():
    async def check():
        bridge = NotebookBridge(None, "worker")
        bridge.turn_id = "turn"
        bridge.call = AsyncMock(return_value={"reply": {"review": {"id": "review", "revision": 1, "status": "prepared"}, "say": "review"}})
        native_id = "functions.notebook_command:0/provider.call+1"
        await bridge.command({"operation": "prepare_entry"}, native_id, "turn")
        transport_id = bridge.call.call_args.kwargs["callId"]
        assert transport_id.startswith("call_") and len(transport_id) == 69
        assert transport_id.replace("_", "").isalnum()
        assert bridge.review_offer[0] == native_id
        await bridge.command({"operation": "prepare_entry"}, native_id, "turn")
        assert bridge.call.call_args.kwargs["callId"] == transport_id
        bridge.call.return_value = {"reply": {"say": "Verified balance"}, "delivery": "terminal"}
        await bridge.command({"operation": "respond_to_review"}, native_id, "turn")
        assert bridge.terminal_offer[0] == native_id
    asyncio.run(check())


def bridge_state(**fields):
    defaults = dict(terminal_offer=None, audio_failures=set(), audio_retry_delays={}, audio_retried_turns=set(),
                    unavailable_turns=set(), review_segments=set(), review_offer=None, latest_responses={})
    defaults.update(fields)
    return SimpleNamespace(**defaults)


class Handle:
    def __init__(self, identity, text):
        self.id = identity
        self.done = asyncio.get_running_loop().create_future()
        self.interrupted = False
        self.chat_items = [SimpleNamespace(type="message", role="assistant", id=f"item-{identity}", text_content=text)]

    def __await__(self):
        return self.done.__await__()

    def exception(self):
        return None


def test_native_completion_keeps_origin_even_when_another_turn_starts():
    async def check():
        events, cleanups = {}, []
        sink = SimpleNamespace(set_attributes=Mock())
        session = SimpleNamespace(on=lambda name: lambda fn: events.update({name: fn}),
                                  output=SimpleNamespace(transcription=sink, audio=None, audio_enabled=False))
        bridge = bridge_state(pending_response="first", response_tasks=set(), call=AsyncMock(), controlled_review=None, output_version=0)
        ctx = SimpleNamespace(add_shutdown_callback=cleanups.append)
        install_response_receipts(ctx, session, bridge)
        first = Handle("speech-1", "first answer")
        events["speech_created"](SimpleNamespace(source="generate_reply", speech_handle=first))
        bridge.pending_response = "second"
        second = Handle("speech-2", "second answer")
        events["speech_created"](SimpleNamespace(source="generate_reply", speech_handle=second))
        await asyncio.sleep(0)
        second.done.set_result(None)
        await asyncio.sleep(0)
        first.interrupted = True
        first.done.set_result(None)
        await asyncio.gather(*bridge.response_tasks)
        receipts = [(call.args[0], call.kwargs) for call in bridge.call.call_args_list]
        assert receipts[0] == ("response_started", {"turnId": "first", "responseId": "speech-1"})
        assert receipts[1] == ("response_started", {"turnId": "second", "responseId": "speech-2"})
        assert receipts[-1][1]["turnId"] == "first"
        assert receipts[-1][1]["status"] == "interrupted"
        assert receipts[-1][1]["items"] == [{"id": "item-speech-1", "text": "first answer"}]
        assert sink.set_attributes.call_args_list[0].args[0] == {"sakshi.turnId": "first", "sakshi.responseId": "speech-1"}
        await cleanups[0]()
    asyncio.run(check())


def test_readback_cannot_become_a_conversation_response_and_cleanup_cancels_waiters():
    async def check():
        events, cleanups = {}, []
        sink = SimpleNamespace(set_attributes=Mock())
        session = SimpleNamespace(on=lambda name: lambda fn: events.update({name: fn}),
                                  output=SimpleNamespace(transcription=sink, audio=None, audio_enabled=False))
        bridge = bridge_state(pending_response="turn", response_tasks=set(), call=AsyncMock(), controlled_review=None, output_version=0)
        install_response_receipts(SimpleNamespace(add_shutdown_callback=cleanups.append), session, bridge)
        events["speech_created"](SimpleNamespace(source="say", speech_handle=Handle("readback", "read")))
        assert not bridge.response_tasks and bridge.pending_response == "turn"
        assert sink.set_attributes.call_args.args[0]["sakshi.turnId"] == ""
        events["speech_created"](SimpleNamespace(source="generate_reply", speech_handle=Handle("native", "waiting")))
        await asyncio.sleep(0)
        tasks = list(bridge.response_tasks)
        await cleanups[0]()
        assert all(task.cancelled() for task in tasks)
    asyncio.run(check())


def test_controlled_review_retires_the_generating_handle_checkpoint():
    async def check():
        events, cleanups = {}, []
        session = SimpleNamespace(on=lambda name: lambda fn: events.update({name: fn}),
                                  output=SimpleNamespace(transcription=None, audio=None, audio_enabled=False))
        bridge = bridge_state(pending_response="turn", response_tasks=set(), call=AsyncMock(),
                              controlled_review=None, output_version=0)
        install_response_receipts(SimpleNamespace(add_shutdown_callback=cleanups.append), session, bridge)
        generation = Handle("generation", "obsolete continuation")
        events["speech_created"](SimpleNamespace(source="generate_reply", speech_handle=generation))
        await asyncio.sleep(0)
        bridge.controlled_review = ("call", "turn", {"id": "review", "revision": 1}, "Exact review")
        controlled = Handle("controlled", "Exact review")
        events["speech_created"](SimpleNamespace(source="say", speech_handle=controlled))
        await asyncio.sleep(0)
        controlled.done.set_result(None)
        generation.done.set_result(None)
        await asyncio.gather(*bridge.response_tasks)
        completed = [call.kwargs for call in bridge.call.call_args_list if call.args[0] == "response_completed"]
        assert len(completed) == 1
        assert completed[0]["responseId"] == "controlled"
        assert completed[0]["reviewPresentation"]["id"] == "review"
        await cleanups[0]()
    asyncio.run(check())


@pytest.mark.parametrize("enabled,interrupted,muted,expected", [
    (True, False, False, True), (False, False, False, False),
    (True, True, False, False), (True, False, True, False),
])
def test_controlled_review_requires_real_native_playout(enabled, interrupted, muted, expected):
    async def check():
        events, audio_events, cleanups = {}, {}, []
        audio = SimpleNamespace(on=lambda name: lambda fn: audio_events.update({name: fn}))
        review = {"id": "review", "revision": 2, "status": "prepared"}
        bridge = bridge_state(pending_response=None, response_tasks=set(), call=AsyncMock(),
            controlled_review=None, output_version=0, turn_id="turn", closed=False, review_segments=set(),
            review_offer=("call", "turn", review, "Authoritative financial review"), local_playout=None)
        handle = Handle("controlled", "Authoritative financial review")
        session = SimpleNamespace(on=lambda name: lambda fn: events.update({name: fn}),
            output=SimpleNamespace(transcription=None, audio=audio, audio_enabled=enabled),
            current_speech=None, user_state="listening")
        def say(text, **kwargs):
            events["speech_created"](SimpleNamespace(source="say", speech_handle=handle))
            return handle
        session.say = Mock(side_effect=say)
        install_response_receipts(SimpleNamespace(add_shutdown_callback=cleanups.append), session, bridge)
        event = SimpleNamespace(function_calls=[SimpleNamespace(name="notebook_command", call_id="call")], cancel_tool_reply=Mock())
        events["function_tools_executed"](event)
        session.say.assert_called_once_with("Authoritative financial review", allow_interruptions=True)
        event.cancel_tool_reply.assert_called_once()
        session.current_speech = handle
        audio_events["playback_finished"](SimpleNamespace(interrupted=interrupted, playback_position=2.0))
        if muted:
            bridge.output_version += 1
        handle.interrupted = interrupted
        handle.done.set_result(None)
        await asyncio.gather(*bridge.response_tasks)
        result = bridge.call.call_args_list[-1]
        assert result.args[0] == "response_completed"
        assert result.kwargs["reviewPresentation"] == {"id": "review", "revision": 2, "played": expected}
        await cleanups[0]()
    asyncio.run(check())


def test_explicit_resume_uses_device_reconciliation_and_never_regenerates_a_completed_request():
    async def check():
        methods = {}
        participant = SimpleNamespace(register_rpc_method=lambda name: lambda fn: methods.update({name: fn}))
        ctx = SimpleNamespace(room=SimpleNamespace(local_participant=participant), add_shutdown_callback=Mock())
        session = SimpleNamespace(interrupt=AsyncMock(), generate_reply=Mock())
        bridge = bridge_state(identity="worker", closed=False, lock=asyncio.Lock(),
                                 accepted={"input": "balance"}, begin_turn=AsyncMock(return_value={"generate": False}))
        agent = SimpleNamespace()
        install_notebook_rpc(ctx, session, agent, bridge)
        result = await methods["voice.text"](SimpleNamespace(caller_identity="worker",
                  payload='{"id":"input","text":"balance","resume":true}'))
        assert 'true' in result
        bridge.begin_turn.assert_awaited_once_with("balance", "input", None, True)
        session.generate_reply.assert_not_called()
    asyncio.run(check())


def test_command_recovery_reaches_model_without_tool_failure():
    import json
    recovery = {"error": True, "code": "proposal_rejected", "reason": "Use the current draft ID and revision",
                "recovery": {"draft": {"id": "device-draft", "revision": 2, "unclassifiedPaise": 80000}, "missing": ["kind"]}}
    async def check():
        room = SimpleNamespace(local_participant=SimpleNamespace(perform_rpc=AsyncMock(return_value=json.dumps(recovery))))
        bridge = NotebookBridge(room, "worker")
        bridge.turn_id = "turn"
        bridge.review_offer = ("obsolete",)
        result = await bridge.command({"operation": "review_entry", "revision": 1}, "provider.call", "turn")
        assert result == recovery
        assert bridge.review_offer is None and bridge.terminal_offer is None
    # All awaits complete immediately in these mocks; no event loop or network.
    coroutine = check()
    with pytest.raises(StopIteration):
        coroutine.send(None)


def test_notebook_tools_construct_with_valid_metadata():
    from app.tools.notebook import notebook_tools
    tools = notebook_tools(SimpleNamespace())
    assert {tool.name for tool in tools} == {"notebook_context", "notebook_command"}
    assert all(len(tool.description) <= 500 for tool in tools)

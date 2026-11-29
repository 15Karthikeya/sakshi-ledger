"""Native lifecycle provenance, using local fakes and no provider calls."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from app.services.notebook import install_response_receipts, install_notebook_rpc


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
                                  output=SimpleNamespace(transcription=sink))
        bridge = SimpleNamespace(pending_response="first", response_tasks=set(), call=AsyncMock())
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
                                  output=SimpleNamespace(transcription=sink))
        bridge = SimpleNamespace(pending_response="turn", response_tasks=set(), call=AsyncMock())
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


def test_explicit_resume_uses_device_reconciliation_and_never_regenerates_a_completed_request():
    async def check():
        methods = {}
        participant = SimpleNamespace(register_rpc_method=lambda name: lambda fn: methods.update({name: fn}))
        ctx = SimpleNamespace(room=SimpleNamespace(local_participant=participant), add_shutdown_callback=Mock())
        session = SimpleNamespace(interrupt=AsyncMock(), generate_reply=Mock())
        bridge = SimpleNamespace(identity="worker", closed=False, lock=asyncio.Lock(),
                                 accepted={"input": "balance"}, begin_turn=AsyncMock(return_value={"generate": False}))
        agent = SimpleNamespace()
        install_notebook_rpc(ctx, session, agent, bridge)
        result = await methods["voice.text"](SimpleNamespace(caller_identity="worker",
                  payload='{"id":"input","text":"balance","resume":true}'))
        assert 'true' in result
        bridge.begin_turn.assert_awaited_once_with("balance", "input", None, True)
        session.generate_reply.assert_not_called()
    asyncio.run(check())

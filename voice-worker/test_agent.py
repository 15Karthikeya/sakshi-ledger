"""Offline SDK/bridge checks. These do not claim real acoustic performance."""
import asyncio
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from livekit.agents import APIConnectOptions, SessionConnectOptions, TurnHandlingOptions
from livekit.agents.llm import StopResponse
from livekit.plugins import sarvam

from agent import NotebookVoice


class VoiceBridgeTests(unittest.IsolatedAsyncioTestCase):
    def fake(self, response=None):
        rpc = AsyncMock(return_value=json.dumps(response or {"say": "Please confirm 500"}))
        return SimpleNamespace(
            ctx=SimpleNamespace(room=SimpleNamespace(local_participant=SimpleNamespace(perform_rpc=rpc)), shutdown=Mock()),
            identity="worker-test", turns=0, started=time.monotonic(),
            session=SimpleNamespace(say=Mock()),
        )

    async def test_only_the_notebook_result_is_spoken(self):
        agent = self.fake()
        with self.assertRaises(StopResponse):
            await NotebookVoice.on_user_turn_completed(agent, None, SimpleNamespace(text_content="earned 500"))
        agent.session.say.assert_called_once_with("Please confirm 500", allow_interruptions=True)
        call = agent.ctx.room.local_participant.perform_rpc.call_args.kwargs
        self.assertEqual(call["method"], "sakshi.turn")
        self.assertEqual(call["destination_identity"], "worker-test")
        self.assertEqual(json.loads(call["payload"])["text"], "earned 500")

    async def test_timeout_is_not_retried_or_narrated_as_a_saved_entry(self):
        agent = self.fake()
        agent.ctx.room.local_participant.perform_rpc.side_effect = TimeoutError()
        with self.assertRaises(StopResponse):
            await NotebookVoice.on_user_turn_completed(agent, None, SimpleNamespace(text_content="yes"))
        agent.ctx.room.local_participant.perform_rpc.assert_awaited_once()
        agent.session.say.assert_not_called()

    async def test_cancellation_propagates_without_late_speech(self):
        agent = self.fake()
        agent.ctx.room.local_participant.perform_rpc.side_effect = asyncio.CancelledError()
        with self.assertRaises(asyncio.CancelledError):
            await NotebookVoice.on_user_turn_completed(agent, None, SimpleNamespace(text_content="earned 500"))
        agent.session.say.assert_not_called()

    async def test_ignored_browser_turn_is_not_spoken(self):
        agent = self.fake({"say": "obsolete", "ignored": True})
        with self.assertRaises(StopResponse):
            await NotebookVoice.on_user_turn_completed(agent, None, SimpleNamespace(text_content="500"))
        agent.session.say.assert_not_called()

    async def test_turn_budget_closes_the_session(self):
        agent = self.fake()
        agent.turns = 50
        with self.assertRaises(StopResponse):
            await NotebookVoice.on_user_turn_completed(agent, None, SimpleNamespace(text_content="balance"))
        agent.ctx.shutdown.assert_called_once_with(reason="session_limit")
        agent.ctx.room.local_participant.perform_rpc.assert_not_called()

    async def test_installed_native_providers_support_configured_streaming(self):
        stt = sarvam.STT(api_key="offline-test", model="saaras:v4", language="te-IN", mode="codemix")
        tts = sarvam.TTS(api_key="offline-test", model="bulbul:v3", target_language_code="te-IN", speaker="shubh")
        self.assertTrue(stt.capabilities.streaming)
        self.assertTrue(tts.capabilities.streaming)
        TurnHandlingOptions(turn_detection="vad", interruption={"mode": "vad"}, endpointing={"min_delay": 0.65})
        SessionConnectOptions(stt_conn_options=APIConnectOptions(max_retry=0, timeout=8))
        await stt.aclose()
        await tts.aclose()


if __name__ == "__main__":
    unittest.main()

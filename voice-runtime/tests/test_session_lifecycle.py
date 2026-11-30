"""Application lifecycle must not bypass native per-stage error recovery."""
import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from app.main import voice_session


def test_provider_error_preserves_room_until_native_session_closes():
    async def check():
        callbacks = {}
        cleanups = []
        session = MagicMock()
        session.on.side_effect = lambda name: lambda fn: callbacks.setdefault(name, fn)
        session.start = AsyncMock()
        bridge = MagicMock()
        bridge.context = AsyncMock(return_value={})
        bridge.closed = False
        ctx = MagicMock()
        ctx.job.metadata = json.dumps({"identity": "user", "lang": "en-IN", "textOnly": True})
        ctx.connect = AsyncMock()
        ctx.wait_for_participant = AsyncMock()
        ctx.room.local_participant.set_attributes = AsyncMock()
        ctx.add_shutdown_callback.side_effect = cleanups.append
        config = MagicMock()
        with patch("app.main.load_settings"), patch("app.main.language_settings", return_value=config), patch("app.main.NotebookBridge", return_value=bridge), patch("app.main.build_orchestrator"), patch("app.main.create_session", return_value=session), patch("app.main.SakshiAgent"), patch("app.main.restore_history", new_callable=AsyncMock), patch("app.main.install_response_receipts"), patch("app.main.install_workbench", new_callable=AsyncMock), patch("app.main.install_notebook_rpc"):
            await voice_session(ctx)
            for stage in ("llm_error", "tts_error", "stt_error"):
                callbacks["error"](SimpleNamespace(error=SimpleNamespace(
                    type=stage, error=TimeoutError(), recoverable=False)))
            ctx.shutdown.assert_not_called()
            bridge.close.assert_not_called()
            callbacks["close"](None)
            bridge.close.assert_called_once()
            ctx.shutdown.assert_called_once_with(reason="voice_session_closed")
            for cleanup in cleanups:
                await cleanup()
    asyncio.run(check())

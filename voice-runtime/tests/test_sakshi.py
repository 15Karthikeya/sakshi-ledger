"""Sakshi-specific native engine contracts. All credentials are synthetic."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest
from pydantic import ValidationError

from app.bootstrap import build_orchestrator
from app.config.settings import Settings
from app.config.validation import ConfigurationError
from app.main import language_settings
from app.providers.factory import create_stt, create_tts
from app.providers.pipeline import create_session
from app.services.notebook import NotebookBridge, heard_local_review, prepare_turn, say_local_reply
from app.tools.base import ToolFailure
from app.tools.notebook import Command


def environment(**overrides):
    return {
        "LIVEKIT_URL": "ws://localhost:7880",
        "LIVEKIT_API_KEY": "test",
        "LIVEKIT_API_SECRET": "test-secret",
        "SARVAM_API_KEY": "test-sarvam",
        "LLM_API_KEY": "test-llm",
        "GROQ_API_KEY": "test-groq",
        "LLM_MODEL": "openai/gpt-oss-20b",
        **overrides,
    }


def test_only_sakshi_default_tools_are_enabled():
    config = Settings.from_env(environment())
    assert config.use_case == "sakshi" and config.agent_name == "sakshi-voice"
    assert config.tool_allowlist == ("notebook_context", "notebook_command")
    assert config.stt.model == "saaras:v4" and config.tts.model == "bulbul:v3"
    assert not config.infrastructure.persistence_enabled
    with pytest.raises(ConfigurationError):
        Settings.from_env(environment(TOOL_ALLOWLIST="commit_payment"))


def test_sarvam_native_adapters_match_pinned_plugin_without_network():
    async def check():
        config = Settings.from_env(environment())
        for lang in ("te-IN", "hi-IN", "en-IN"):
            selected = language_settings(config, lang)
            speech = create_stt(selected.stt)
            synthesis = create_tts(selected.tts)
            assert speech.capabilities.streaming and speech.capabilities.interim_results
            assert synthesis.capabilities.streaming
            await speech.aclose()
            await synthesis.aclose()
        rt = Settings.from_env(environment(STT_PROVIDER="sarvam_realtime"))
        speech = create_stt(rt.stt)
        assert speech.model == "saaras:v3-realtime"
        await speech.aclose()

    asyncio.run(check())


def test_realtime_model_mismatch_fails_before_inference():
    with pytest.raises(ConfigurationError):
        Settings.from_env(
            environment(STT_PROVIDER="sarvam_realtime", STT_MODEL="saaras:v4")
        )


def test_invalid_voice_and_language_rejected():
    with pytest.raises(ConfigurationError):
        Settings.from_env(environment(TTS_VOICE="invented"))
    with pytest.raises(ConfigurationError):
        language_settings(Settings.from_env(environment()), "xx-IN")
    with pytest.raises(ConfigurationError):
        Settings.from_env(environment(TTS_PROVIDER="groq", TTS_LANGUAGE="te-IN"))


def test_model_cannot_add_approval_or_user_text_to_a_tool():
    for value in (
        {"operation": "commit"},
        {"operation": "prepare_entry", "confirmed": True},
        {"operation": "prepare_entry", "text": "yes"},
    ):
        with pytest.raises(ValidationError):
            Command.model_validate({"turnId": "t1", **value})
    assert (
        Command.model_validate(
            {"operation": "query_balance", "turnId": "turn-1", "from": "2026-11-01"}
        ).model_dump(by_alias=True, exclude_none=True)["from"]
        == "2026-11-01"
    )


def test_bridge_uses_fixed_actor_and_fails_closed_on_disconnect():
    async def check():
        rpc = AsyncMock(return_value=json.dumps({"consumed": False}))
        room = SimpleNamespace(local_participant=SimpleNamespace(perform_rpc=rpc))
        bridge = NotebookBridge(room, "worker-1")
        await bridge.begin_turn("How much did Sharma give me?")
        await bridge.command({"operation": "query_balance"}, "call-1", bridge.turn_id)
        assert all(
            call.kwargs["destination_identity"] == "worker-1"
            for call in rpc.call_args_list
        )
        sent = json.loads(rpc.call_args_list[-1].kwargs["payload"])
        assert sent["turnId"] == bridge.turn_id and "text" not in sent
        bridge.close()
        with pytest.raises(ToolFailure):
            await bridge.command({"operation": "prepare_entry"}, "late", "old-turn")

    asyncio.run(check())


def test_actual_user_turn_reaches_native_model_without_local_consumption():
    async def check():
        bridge = SimpleNamespace(
            begin_turn=AsyncMock(
                return_value={"consumed": False, "context": {"turnId": "turn-1"}}
            )
        )
        session = SimpleNamespace(say=Mock())
        result = await prepare_turn(bridge, session, "haan save kar do", "turn-1")
        assert result["consumed"] is False
        bridge.begin_turn.assert_awaited_once_with("haan save kar do", "turn-1", None, False)
        session.say.assert_not_called()

    asyncio.run(check())


def test_local_turn_schedules_speech_without_model_generation():
    async def check():
        bridge = SimpleNamespace(
            begin_turn=AsyncMock(return_value={
                "generate": False, "localSay": "Review this entry.", "localReviewId": "review-1"
            }),
            output_version=1,
        )
        speech = SimpleNamespace(done=Mock(return_value=True), interrupted=False, exception=Mock(return_value=None))
        session = SimpleNamespace(say=Mock(return_value=speech), output=SimpleNamespace(audio_enabled=True))
        result = await prepare_turn(bridge, session, "I earned 500 from Sharma", "turn-1")
        assert result["generate"] is False
        session.say.assert_called_once_with("Review this entry.", allow_interruptions=False)
        assert bridge.local_playout is session.say.return_value
        assert bridge.local_playout_version == 1
        assert heard_local_review(bridge, session) is None
        bridge.local_playbacks.append(SimpleNamespace(interrupted=False, playback_position=1))
        assert heard_local_review(bridge, session) == "review-1"
        speech.interrupted = True
        assert heard_local_review(bridge, session) is None
        speech.interrupted = False
        bridge.output_version += 1
        assert heard_local_review(bridge, session) is None
        say_local_reply(bridge, session, {"localSay": "The balance is ₹0."})
        assert heard_local_review(bridge, session) is None

    asyncio.run(check())


def test_native_executor_enforces_tool_allowlist_and_validates_outputs():
    async def check():
        bridge = SimpleNamespace(
            context=AsyncMock(return_value={"context": {"today": "2026-11-29"}}),
            command=AsyncMock(return_value={"reply": {"say": "Please confirm"}}),
        )
        config = Settings.from_env(environment())
        orchestrator = build_orchestrator(config, bridge)
        orchestrator.state.actor_id = "worker"
        result = await orchestrator.executor.execute(
            "notebook_command",
            {"operation": "prepare_entry", "turnId": "turn-1", "earned": "500.25"},
            call_id="c1",
        )
        assert result.status == "completed" and not result.data.get("saved")
        denied = await orchestrator.executor.execute("approve", {}, call_id="c2")
        assert denied.status == "denied"
        assert not any(
            t.side_effects
            for t in orchestrator.registry.selected(orchestrator.allowlist)
        )
        await orchestrator.executor.close()

    asyncio.run(check())


def test_actual_sarvam_pipeline_accepts_unicode_keyterms():
    async def check():
        for provider in ("sarvam", "sarvam_realtime"):
            config = Settings.from_env(environment(STT_PROVIDER=provider))
            with (
                patch("app.providers.pipeline.silero.VAD.load", return_value=object()),
                patch("app.providers.pipeline.AgentSession") as session,
            ):
                create_session(config, keyterms=("శర్మ", "निर्मला"))
                kwargs = session.call_args.kwargs
                assert kwargs["stt"].capabilities.streaming
                assert kwargs["turn_handling"]["preemptive_generation"] == {"enabled": False}
                assert "శర్మ" in kwargs["stt"]._opts.prompt
                assert kwargs["conn_options"].stt_conn_options.max_retry == 0
                for key in ("stt", "llm", "tts"):
                    await kwargs[key].aclose()

    asyncio.run(check())


def test_sakshi_profiles_select_native_tool_llms_without_changing_speech():
    for profile in ("sakshi_sarvam", "sakshi_sarvam_groq", "sakshi_sarvam_gemini"):
        env = environment(
            VOICE_PROFILE=profile,
            GROQ_API_KEY="test-groq",
            GOOGLE_API_KEY="test-google",
        )
        env.pop("LLM_MODEL")
        settings = Settings.from_env(env)
        assert settings.stt.provider == "sarvam" and settings.tts.provider == "sarvam"
        assert settings.stt.language == "te-IN"


def test_text_only_session_constructs_neither_capture_nor_synthesis():
    async def check():
        config = Settings.from_env(environment())
        with (
            patch("app.providers.pipeline.create_stt") as stt,
            patch("app.providers.pipeline.create_tts") as tts,
            patch("app.providers.pipeline.AgentSession") as session,
        ):
            create_session(config, input_enabled=False, output_enabled=False)
            stt.assert_not_called()
            tts.assert_not_called()
            assert session.call_args.kwargs["stt"] is None
            assert session.call_args.kwargs["tts"] is None
            await session.call_args.kwargs["llm"].aclose()

    asyncio.run(check())


def test_text_only_configuration_does_not_require_unused_speech_credentials():
    async def check():
        settings = Settings.from_env(environment(SARVAM_API_KEY=""))
        assert not settings.stt.api_key and not settings.tts.api_key
        with pytest.raises(ValueError):
            create_stt(settings.stt)
        with patch("app.providers.pipeline.AgentSession") as session:
            create_session(settings, input_enabled=False, output_enabled=False)
            await session.call_args.kwargs["llm"].aclose()

    asyncio.run(check())


def test_doctor_does_not_claim_missing_speech_keys_are_present():
    from app.providers.doctor import offline_report

    report = offline_report(Settings.from_env(environment(SARVAM_API_KEY="")))
    assert report["result"] == "missing_credentials"
    assert report["stages"][0]["credentials"] == "missing_credentials"
    assert all(stage["inference"] == "not_tested" for stage in report["stages"])

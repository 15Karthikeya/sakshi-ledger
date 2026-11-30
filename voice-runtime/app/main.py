"""Sakshi's only cloud conversation entrypoint, built on Voice-Starter main."""

import asyncio
import json
import logging
import os
import sys
import time
from dataclasses import replace
from logging.handlers import RotatingFileHandler
from pathlib import Path

from livekit.agents import Agent, AgentServer, APIError, JobContext, cli, room_io
from livekit.agents.llm import FallbackAdapter, StopResponse

from app.agents.orchestrator import MainAgent
from app.bootstrap import build_orchestrator
from app.config.providers import validate_model_options
from app.config.settings import ConfigurationError, load_settings
from app.providers.factory import preload_provider_plugins
from app.providers.pipeline import create_session
from app.providers.registry import ProviderError, registry
from app.services.llm_budget import (
    BudgetUnavailable,
    prepare_tokenizer,
    provider_budget,
    working_context,
)
from app.services.notebook import (
    NotebookBridge,
    heard_local_review,
    install_notebook_rpc,
    install_response_receipts,
    prepare_turn,
    say_local_reply,
    restore_history,
    turn_context,
)
from app.services.workbench import install_workbench
from app.workbench.contracts import TOPIC, encode_event

logger = logging.getLogger("sakshi.voice")


class SakshiAgent(MainAgent):
    def __init__(self, settings, orchestrator, bridge):
        super().__init__(settings, orchestrator)
        self.bridge = bridge
        self.voice_config = settings
        self.llm_calls = {}

    async def llm_node(self, chat_ctx, tools, model_settings):
        options = self.voice_config.observability
        quota = provider_budget(self.voice_config.llm)
        turn = self.bridge.turn_id
        self.llm_calls.setdefault(turn, 0)
        if len(self.llm_calls) > 64:
            self.llm_calls = {turn: self.llm_calls[turn]}
        started = time.monotonic()
        reservation = None
        try:
            budget = min(options.llm_context_tokens,
                         quota.available(options.llm_tokens_per_minute))
            work, tokens = working_context(chat_ctx, tools, budget,
                                           options.llm_completion_tokens)
            reservation = quota.reserve(tokens, options.llm_tokens_per_minute)
            self.llm_calls[turn] += 1
            logger.info("voice_metric type=llm_request call=%s reserved_tokens=%s preparation_ms=%.1f",
                        self.llm_calls[turn], tokens, (time.monotonic() - started) * 1000)
            async for chunk in Agent.default.llm_node(self, work, tools, model_settings):
                if getattr(chunk, "usage", None) is not None:
                    quota.reconcile(reservation, chunk.usage.total_tokens)
                yield chunk
        except (BudgetUnavailable, APIError) as error:
            # No replay, background generation, or tool retry. Keep the request
            # resumable using existing device receipts, even after partial output.
            self.bridge.unavailable_turns.add(turn)
            logger.info("voice_failure stage=llm_request cause=%s retained=true call=%s duration_ms=%.1f",
                        type(error).__name__, self.llm_calls[turn], (time.monotonic() - started) * 1000)
            yield "The voice provider is temporarily unavailable. Your request and draft are kept. Please try continuing shortly."
        finally:
            # Unknown usage (timeout/interruption) keeps the full reservation.
            logger.info("voice_metric type=llm_node call=%s duration_ms=%.1f",
                        self.llm_calls[turn], (time.monotonic() - started) * 1000)

    async def on_user_turn_completed(self, turn_ctx, new_message):
        text = new_message.text_content
        if not text:
            raise StopResponse()
        if len(text) > 1000:
            self.bridge.turn_id = None
            await self.bridge.call("invalidate")
            raise StopResponse()
        async with self.bridge.lock:
            speech = self.bridge.local_playout
            if speech is not None and not speech.done():
                raise StopResponse()
            result = await prepare_turn(
                self.bridge, self.session, text, new_message.id, new_message.created_at,
                voice_input=True, heard_review_id=heard_local_review(self.bridge, self.session),
            )
            if result.get("generate") is False:
                raise StopResponse()
            turn_context(turn_ctx, result)
        # Native chat history supplies language context. Current device facts must
        # be fetched with notebook_context, never cached employer IDs/balances.


def language_settings(settings, lang, *, input_enabled=True, output_enabled=True):
    if lang not in {"te-IN", "hi-IN", "en-IN"}:
        raise ConfigurationError("Unsupported notebook language")
    configs = {}
    for category in ("stt", "tts"):
        if (category == "stt" and not input_enabled) or (category == "tts" and not output_enabled):
            continue
        config = replace(getattr(settings, category), language=lang)
        # Language-specific v4 voice is selected from explicit reviewed config.
        if (
            category == "tts"
            and config.provider == "sarvam"
            and config.model == "bulbul:v4-flash"
        ):
            voice = os.getenv("SARVAM_SPEAKER_" + lang[:2].upper(), "")
            if not voice:
                raise ConfigurationError(
                    "bulbul:v4-flash requires SARVAM_SPEAKER for this language"
                )
            config = replace(config, voice=voice)
        validate_model_options(config, registry.get(category, config.provider))
        configs[category] = config
    # Validate every fallback against the actual session language as well.
    fallbacks = tuple(
        replace(f, language=lang) if f.category in {"stt", "tts"} else f
        for f in settings.fallbacks
    )
    for f in fallbacks:
        if (f.category == "stt" and not input_enabled) or (f.category == "tts" and not output_enabled):
            continue
        validate_model_options(f, registry.get(f.category, f.provider))
    return replace(
        settings,
        **configs,
        fallbacks=fallbacks,
        instructions=settings.instructions
        + f"\nReply in {lang}; preserve employer names and natural code-switching.",
    )


def configure_diagnostics():
    """Keep only structural diagnostics locally, never transcripts/vendor bodies."""
    if any(getattr(handler, "sakshi_diagnostics", False) for handler in logger.handlers):
        return
    try:
        directory = Path(__file__).resolve().parents[2] / ".local"
        directory.mkdir(exist_ok=True)
        handler = RotatingFileHandler(
            directory / f"voice-diagnostics-{os.getpid()}.log",
            maxBytes=512000, backupCount=1, encoding="utf-8",
        )
        handler.sakshi_diagnostics = True
        handler.addFilter(lambda record: record.getMessage().startswith(
            ("voice_failure ", "voice_metric ", "voice_session_closed ", "voice_provider ")))
        handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
    except OSError:
        logger.warning("Local voice diagnostics unavailable")


async def voice_session(ctx: JobContext):
    configure_diagnostics()
    metadata = json.loads(ctx.job.metadata or "{}")
    identity, lang = metadata.get("identity"), metadata.get("lang")
    if not isinstance(identity, str) or not identity or len(identity) > 100:
        raise ConfigurationError("Invalid trusted dispatch identity")
    config = language_settings(
        load_settings(), lang,
        input_enabled=not metadata.get("textOnly", False),
        output_enabled=metadata.get("audio", True) is not False,
    )
    await ctx.connect()
    await ctx.wait_for_participant(identity=identity)
    bridge = NotebookBridge(ctx.room, identity)
    orchestrator = build_orchestrator(config, bridge)
    orchestrator.state.actor_id = identity
    # Employer hints are an STT concern. Text/readback sessions do not need a
    # microphone or notebook-context handshake just to start native playback.
    context = {} if metadata.get("textOnly", False) else await bridge.context()
    names = tuple(
        e["name"]
        for e in context.get("context", {}).get("employers", [])
        if isinstance(e, dict) and isinstance(e.get("name"), str)
    )
    session = create_session(
        config,
        keyterms=names,
        input_enabled=not metadata.get("textOnly", False),
        output_enabled=metadata.get("audio", True) is not False,
    )
    agent = SakshiAgent(config, orchestrator, bridge)

    if isinstance(session.llm, FallbackAdapter):
        @session.llm.on("llm_availability_changed")
        def availability(event):
            logger.info("voice_provider model=%s available=%s", event.llm.model, event.available)

    @session.on("close")
    def closed(_event):
        logger.info("voice_session_closed reason=%s", getattr(_event, "reason", "unknown"))
        bridge.close()
        ctx.shutdown(reason="voice_session_closed")

    @session.on("error")
    def failed(event):
        error = event.error
        cause = getattr(error, "error", None)
        # Log structural diagnostics only: vendor messages can include transcripts,
        # request bodies or secrets. Preserve native recovery and write guards.
        recoverable = getattr(error, "recoverable", False)
        if getattr(error, "type", None) == "llm_error" and (
            getattr(cause, "status_code", None) in {429, 408, 500, 502, 503, 504}
            or type(cause).__name__ in {"APITimeoutError", "APIConnectionError"}
        ):
            # This marks session survivability, not permission to retry inference.
            # The llm_node reports the failed turn; native speech remains usable.
            error.recoverable = True
        logger.error(
            "voice_failure stage=%s cause=%s status=%s recoverable=%s",
            getattr(error, "type", "unknown"),
            type(cause).__name__ if cause is not None else type(error).__name__,
            getattr(cause, "status_code", None),
            recoverable,
        )
        turn_id = bridge.generating_turn
        stage = getattr(error, "type", None)
        if (stage == "llm_error"
                and getattr(cause, "status_code", None) == 429 and not recoverable
                and turn_id and turn_id == bridge.turn_id and turn_id != bridge.limited_turn):
            bridge.limited_turn = turn_id

            async def continue_locally():
                async with bridge.lock:
                    if bridge.closed or bridge.turn_id != turn_id:
                        return
                    try:
                        result = await bridge.call("model_limited", turnId=turn_id)
                        if result.get("blocked"):
                            session.say({
                                "te-IN": "AI ప్రస్తుతం అందుబాటులో లేదు. కొనసాగించే ముందు స్క్రీన్‌పై ఎంట్రీని చూడండి.",
                                "hi-IN": "AI अभी उपलब्ध नहीं है। आगे बढ़ने से पहले स्क्रीन पर एंट्री देखें।",
                                "en-IN": "The AI is temporarily rate-limited. Check the entry on screen before continuing.",
                            }[lang], allow_interruptions=False)
                        else:
                            say_local_reply(bridge, session, result)
                    except Exception:
                        logger.warning("Local continuation unavailable")

            task = asyncio.create_task(continue_locally())
            bridge.response_tasks.add(task)
            task.add_done_callback(bridge.response_tasks.discard)
        elif stage in ("stt_error", "tts_error") and not recoverable:
            async def notify_speech_failure():
                try:
                    await ctx.room.local_participant.publish_data(
                        encode_event({"type": "error", "code": "provider_unavailable", "message": stage}),
                        reliable=True, topic=TOPIC, destination_identities=[identity],
                    )
                except Exception:
                    logger.warning("Could not deliver speech failure")

            task = asyncio.create_task(notify_speech_failure())
            bridge.response_tasks.add(task)
            task.add_done_callback(bridge.response_tasks.discard)
        # The native AgentSession counts consecutive stage errors and closes
        # only after its configured limit. Closing here on the first failed
        # response bypassed that recovery policy and discarded the live turn.
        # Its close event above remains the sole session shutdown owner.

    @session.on("metrics_collected")
    def metrics(event):
        metric = event.metrics
        if metric.type == "vad_metrics":
            return
        timings = {
            name: value
            for name in (
                "duration",
                "ttft",
                "ttfb",
                "end_of_utterance_delay",
                "transcription_delay",
                "tokens_per_second",
                "prompt_tokens",
                "prompt_cached_tokens",
                "completion_tokens",
                "reasoning_tokens",
                "total_tokens",
            )
            if isinstance((value := getattr(metric, name, None)), (int, float))
        }
        metadata = getattr(metric, "metadata", None)
        logger.info(
            "voice_metric type=%s provider=%s model=%s timings=%s",
            metric.type, getattr(metadata, "model_provider", None),
            getattr(metadata, "model_name", None), timings,
        )

    @session.on("conversation_item_added")
    def turn_metrics(event):
        values = getattr(event.item, "metrics", None) or {}
        timings = {name: values[name] for name in (
            "e2e_latency", "llm_node_ttft", "tts_node_ttfb", "playback_latency",
        ) if isinstance(values.get(name), (int, float))}
        if timings:
            logger.info("voice_metric type=turn timings=%s", timings)

    @session.on("user_state_changed")
    def user_state(event):
        async def publish():
            await ctx.room.local_participant.set_attributes(
                {"sakshi.user.state": event.new_state}
            )

        asyncio.create_task(publish())

    await session.start(
        agent=agent,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            participant_identity=identity,
            audio_input=not metadata.get("textOnly", False),
            close_on_disconnect=True,
            audio_output=metadata.get("audio", True) is not False,
        ),
        record=False,
    )
    await restore_history(agent, bridge)
    install_response_receipts(ctx, session, bridge)

    await install_workbench(ctx, session, lang, orchestrator)
    install_notebook_rpc(ctx, session, agent, bridge)
    await ctx.room.local_participant.set_attributes(
        {"sakshi.ready": "true", "voice.language": lang}
    )

    # No unsolicited model greeting/action: wait for the user's request.
    async def expire():
        while not bridge.closed:
            await asyncio.sleep(30)
            # Idle cleanup rather than a five-minute wall-clock cutoff mid-task.
            if time.monotonic() - bridge.last_activity > 900:
                bridge.close()
                ctx.shutdown(reason="conversation_idle")
                return

    expiry = asyncio.create_task(expire())

    async def cleanup():
        expiry.cancel()
        await asyncio.gather(expiry, return_exceptions=True)

    ctx.add_shutdown_callback(cleanup)


def create_server():
    download_only = "download-files" in sys.argv or "--help" in sys.argv
    if "download-files" in sys.argv:
        prepare_tokenizer()
    settings = None if download_only else load_settings()
    if settings:
        preload_provider_plugins(
            (settings.stt, settings.llm, settings.tts, *settings.fallbacks)
        )
    server = AgentServer(
        host="127.0.0.1",
        port=int(os.environ.get("VOICE_WORKER_PORT", "8788")),
        drain_timeout=30,
        shutdown_process_timeout=140,
        **(
            {
                "ws_url": settings.livekit_url,
                "api_key": settings.livekit_api_key,
                "api_secret": settings.livekit_api_secret,
            }
            if settings
            else {}
        ),
    )
    server.rtc_session(agent_name=settings.agent_name if settings else "sakshi-voice")(
        voice_session
    )
    return server


if __name__ == "__main__":
    try:
        cli.run_app(create_server())
    except (ConfigurationError, ProviderError) as error:
        raise SystemExit(f"Configuration error: {error}") from None

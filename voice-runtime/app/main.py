"""Sakshi's only cloud conversation entrypoint, built on Voice-Starter main."""

import asyncio
import hashlib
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
    ContextTooLarge,
    QuotaUnavailable,
    active_reservation,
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
from app.services.voice_messages import voice_message
from app.tools.base import ToolFailure

logger = logging.getLogger("sakshi.voice")


class SakshiAgent(MainAgent):
    def __init__(self, settings, orchestrator, bridge):
        super().__init__(settings, orchestrator)
        self.bridge = bridge
        self.voice_config = settings
        self.llm_calls = {}

    async def llm_node(self, chat_ctx, tools, model_settings):
        options = self.voice_config.observability
        token_limit = options.tokens_per_minute(self.voice_config.llm.provider)
        context_limit = options.context_tokens(self.voice_config.llm.provider)
        turn = self.bridge.turn_id
        turn_tag = hashlib.sha256(str(turn).encode()).hexdigest()[:12]
        self.llm_calls.setdefault(turn, 0)
        started = time.monotonic()
        reservation_context = None
        quota = None
        tokens = context_limit
        try:
            quota = provider_budget(self.voice_config.llm)
            work, tokens = working_context(chat_ctx, tools, context_limit,
                                           options.llm_completion_tokens)
            available = quota.available(token_limit)
            if tokens > available:
                try:
                    work, tokens = working_context(chat_ctx, tools, available,
                                                   options.llm_completion_tokens)
                except ContextTooLarge:
                    raise QuotaUnavailable(quota.retry_at(tokens, token_limit)) from None
            reservation = quota.reserve(tokens, token_limit)
            reservation_context = active_reservation.set(reservation)
            self.llm_calls[turn] += 1
            current_user = max((i for i, item in enumerate(work.items) if item.type == "message" and item.role == "user"), default=0)
            continuation = any(item.type == "function_call_output" for item in work.items[current_user:])
            logger.info("voice_metric type=llm_request turn=%s call=%s continuation=%s reserved_tokens=%s preparation_ms=%.1f",
                        turn_tag, self.llm_calls[turn], continuation, tokens, (time.monotonic() - started) * 1000)
            async for chunk in Agent.default.llm_node(self, work, tools, model_settings):
                usage = getattr(chunk, "usage", None)
                if usage is not None:
                    cached = max(0, min(usage.prompt_tokens, usage.prompt_cached_tokens))
                    # Groq confirms cached input exemption AFTER processing.
                    # Reasoning is already included in completion, not added twice.
                    charged = usage.total_tokens - cached if self.voice_config.llm.provider == "groq" else usage.total_tokens
                    quota.reconcile(reservation, max(0, charged), cached_tokens=cached if self.voice_config.llm.provider == "groq" else 0)
                    logger.info("voice_metric type=llm_usage turn=%s input=%s cached=%s completion=%s reasoning=%s actual=%s charged=%s reserved=%s",
                                turn_tag, usage.prompt_tokens, cached, usage.completion_tokens,
                                usage.reasoning_tokens, usage.total_tokens, charged, tokens)
                yield chunk
        except (BudgetUnavailable, APIError) as error:
            status = getattr(error, "status_code", None)
            reason, retry_at = "timeout", time.time() + 2
            if isinstance(error, ContextTooLarge):
                reason, retry_at = "context", None
            elif isinstance(error, QuotaUnavailable):
                reason, retry_at = "capacity", error.retry_at
            elif isinstance(error, BudgetUnavailable):
                # Missing/corrupt local assets require setup; ledger contention is temporary.
                reason, retry_at = ("capacity", time.time() + 2) if "busy" in str(error) else ("permanent", None)
            elif status == 429:
                reason = "rate_limit"
                retry_at = quota.retry_at(tokens, token_limit) if quota else time.time() + 60
            elif status is not None and status not in {408, 500, 502, 503, 504}:
                reason, retry_at = "permanent", None
            elif status is None and type(error).__name__ == "APIConnectionError":
                reason = "network"
            self.bridge.unavailable_turns.add(turn)
            if reason in {"rate_limit", "capacity"}:
                async with self.bridge.lock:
                    if self.bridge.closed or self.bridge.turn_id != turn:
                        return
                    try:
                        result = await self.bridge.call("model_limited", turnId=turn,
                                                       retryAt=(retry_at or time.time() + 60) * 1000)
                    except ToolFailure:
                        result = {}
                    if self.bridge.closed or self.bridge.turn_id != turn:
                        return
                    if result.get("handled"):
                        self.bridge.unavailable_turns.discard(turn)
                        say_local_reply(self.bridge, self.session, result)
                        return
            try:
                notice = await self.bridge.call("failure", turnId=turn, reason=reason,
                                               **({"retryAt": retry_at * 1000} if retry_at else {}))
            except ToolFailure:
                notice = {"announce": not self.bridge.closed and self.bridge.turn_id == turn}
            logger.info("voice_failure stage=llm_request cause=%s reason=%s retained=true call=%s",
                        type(error).__name__, reason, self.llm_calls[turn])
            if notice.get("announce"):
                yield voice_message("large" if reason == "context" else "unavailable" if reason == "permanent" or notice.get("exhausted") else "waiting",
                                    getattr(self.bridge, "language", self.voice_config.tts.language))
        finally:
            if reservation_context is not None:
                active_reservation.reset(reservation_context)
            logger.info("voice_metric type=llm_node call=%s duration_ms=%.1f",
                        self.llm_calls.get(turn, 0), (time.monotonic() - started) * 1000)
            if len(self.llm_calls) > 64:
                self.llm_calls = {turn: self.llm_calls.get(turn, 0)}

    async def on_user_turn_completed(self, turn_ctx, new_message):
        text = new_message.text_content
        if not text or not text.strip():
            self.session.say(voice_message("repeat", getattr(self.bridge, "language", self.voice_config.tts.language)), add_to_chat_ctx=False)
            raise StopResponse()
        self.bridge.stt_notice = False
        if len(text) > 4000:
            self.session.say(voice_message("large", getattr(self.bridge, "language", self.voice_config.tts.language)), add_to_chat_ctx=False)
            raise StopResponse()
        async with self.bridge.lock:
            # Native VAD interruption owns barge-in. Never discard a new
            # transcript merely because a local fallback reply was playing.
            try:
                result = await prepare_turn(
                    self.bridge, self.session, text, new_message.id, new_message.created_at,
                    voice_input=True, heard_review_id=heard_local_review(self.bridge, self.session),
                )
            except ToolFailure:
                announced = False
                try:
                    notice = await self.bridge.call("failure", turnId=new_message.id, reason="network", retryAt=(time.time() + 2) * 1000)
                    announced = notice.get("announce", False)
                except ToolFailure:
                    pass
                # No tool/inference was started. If admission itself could not
                # reach the notebook, ask for repetition instead of pretending
                # the financial intention was accepted or saved.
                self.session.say(voice_message("waiting" if announced else "repeat", getattr(self.bridge, "language", self.voice_config.tts.language)), add_to_chat_ctx=False)
                raise StopResponse()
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
    bridge.language = lang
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
        if getattr(error, "type", None) == "tts_error":
            handle = session.current_speech
            transient = getattr(cause, "status_code", None) in {None, 408, 429, 500, 502, 503, 504}
            if handle is not None and transient:
                bridge.audio_failures.add(handle.id)
                bridge.audio_retry_delays[handle.id] = 60 if getattr(cause, "status_code", None) == 429 else 1.5
                error.recoverable = True
        if getattr(error, "type", None) == "stt_error" and not bridge.stt_notice:
            bridge.stt_notice = True
            permanent = getattr(cause, "status_code", None) in {400, 401, 403, 404, 422}
            session.say(voice_message("unavailable" if permanent else "repeat", lang),
                        allow_interruptions=True, add_to_chat_ctx=False)
        logger.error(
            "voice_failure stage=%s cause=%s status=%s recoverable=%s",
            getattr(error, "type", "unknown"),
            type(cause).__name__ if cause is not None else type(error).__name__,
            getattr(cause, "status_code", None),
            recoverable,
        )
        stage = getattr(error, "type", None)
        if stage in ("stt_error", "tts_error") and not recoverable:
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
        spec = registry.get("llm", settings.llm.provider)
        model = settings.llm.model if settings.llm.model in spec.model_metadata else "custom_model_not_catalogued"
        print(f"Voice LLM: provider={settings.llm.provider} model={model} "
              f"local_tokens_per_minute={settings.observability.tokens_per_minute(settings.llm.provider)}", flush=True)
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

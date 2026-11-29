"""Sakshi's only cloud conversation entrypoint, built on Voice-Starter main."""

import asyncio
import json
import logging
import os
import sys
import time
from dataclasses import replace

from livekit.agents import AgentServer, JobContext, cli, room_io
from livekit.agents.llm import StopResponse

from app.agents.orchestrator import MainAgent
from app.bootstrap import build_orchestrator
from app.config.providers import validate_model_options
from app.config.settings import ConfigurationError, load_settings
from app.providers.factory import preload_provider_plugins
from app.providers.pipeline import create_session
from app.providers.registry import ProviderError, registry
from app.services.notebook import (
    NotebookBridge,
    install_notebook_rpc,
    prepare_turn,
    restore_history,
    turn_context,
)
from app.services.workbench import install_workbench

logger = logging.getLogger("sakshi.voice")


class SakshiAgent(MainAgent):
    def __init__(self, settings, orchestrator, bridge):
        super().__init__(settings, orchestrator)
        self.bridge = bridge

    async def on_user_turn_completed(self, turn_ctx, new_message):
        text = new_message.text_content
        if not text:
            raise StopResponse()
        if len(text) > 1000:
            self.bridge.turn_id = None
            await self.bridge.call("invalidate")
            raise StopResponse()
        async with self.bridge.lock:
            result = await prepare_turn(self.bridge, self.session, text, new_message.id, new_message.created_at)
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


async def voice_session(ctx: JobContext):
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

    @session.on("close")
    def closed(_event):
        bridge.close()
        ctx.shutdown(reason="voice_session_closed")

    @session.on("error")
    def failed(event):
        if not getattr(event.error, "recoverable", False):
            bridge.close()
            ctx.shutdown(reason="voice_unavailable")

    @session.on("metrics_collected")
    def metrics(event):
        metric = event.metrics
        timings = {
            name: value
            for name in (
                "duration",
                "ttft",
                "ttfb",
                "end_of_utterance_delay",
                "transcription_delay",
                "tokens_per_second",
            )
            if isinstance((value := getattr(metric, name, None)), (int, float))
        }
        logger.info("voice_metric type=%s timings=%s", metric.type, timings)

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
    memory_tasks = set()

    @session.on("conversation_item_added")
    def remember_item(event):
        item = event.item
        bridge.last_activity = time.monotonic()
        if item.role != "assistant" or not item.text_content:
            return

        async def remember():
            try:
                await bridge.call("memory", id=item.id, text=item.text_content[:4000],
                                  interrupted=getattr(item, "interrupted", False),
                                  createdAt=item.created_at * 1000)
            except Exception:
                logger.warning("Conversation checkpoint unavailable; ledger outcome is unchanged")
        task = asyncio.create_task(remember())
        memory_tasks.add(task)
        task.add_done_callback(memory_tasks.discard)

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
        for task in memory_tasks:
            task.cancel()
        await asyncio.gather(expiry, *memory_tasks, return_exceptions=True)

    ctx.add_shutdown_callback(cleanup)


def create_server():
    download_only = "download-files" in sys.argv or "--help" in sys.argv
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

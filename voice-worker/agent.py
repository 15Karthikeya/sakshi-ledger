"""Native LiveKit speech session adapted from Voice-Starter main.

Exactly one orchestrator remains in Sakshi: local interpretation or the Node
model proxy, then the browser ledger. This worker never stores notebook data,
calls a second LLM, authorizes a write, or improvises financial narration.
"""
import asyncio
import json
import logging
import os
import time
from uuid import uuid4

from dotenv import load_dotenv
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, TurnHandlingOptions, APIConnectOptions, SessionConnectOptions, cli, room_io
from livekit.agents.llm import ChatContext, ChatMessage, StopResponse
from livekit.plugins import sarvam, silero

load_dotenv("../.env")
load_dotenv()
logger = logging.getLogger("sakshi.voice")
server = AgentServer()


class NotebookVoice(Agent):
    def __init__(self, ctx: JobContext, identity: str):
        super().__init__(instructions="Forward each final user turn to the notebook.")
        self.ctx = ctx
        self.identity = identity
        self.turns = 0
        self.started = time.monotonic()

    async def on_user_turn_completed(self, turn_ctx: ChatContext, new_message: ChatMessage):
        text = new_message.text_content
        if not text or len(text) > 1000:
            raise StopResponse()
        self.turns += 1
        if self.turns > 50 or time.monotonic() - self.started > 300:
            self.ctx.shutdown(reason="session_limit")
            raise StopResponse()
        try:
            async with asyncio.timeout(10):
                response = await self.ctx.room.local_participant.perform_rpc(
                    destination_identity=self.identity,
                    method="sakshi.turn",
                    payload=json.dumps({"id": str(uuid4()), "text": text}),
                    response_timeout=9,
                )
                result = json.loads(response)
                if result.get("say") and not result.get("ignored"):
                    self.session.say(result["say"], allow_interruptions=True)
        except asyncio.CancelledError:
            raise
        except Exception:
            # No paid retries and no invented saved/failed outcome on an RPC timeout.
            logger.warning("Notebook turn unavailable; inspect the on-screen draft")
        raise StopResponse()


@server.rtc_session(agent_name="sakshi-voice")
async def entrypoint(ctx: JobContext):
    metadata = json.loads(ctx.job.metadata or "{}")
    identity = metadata.get("identity")
    lang = metadata.get("lang")
    if not isinstance(identity, str) or lang not in {"te-IN", "hi-IN", "en-IN"}:
        raise ValueError("Invalid trusted dispatch metadata")
    await ctx.connect()
    await ctx.wait_for_participant(identity=identity)
    vad = silero.VAD.load()
    # Legacy WebSocket STT works with ordinary Sarvam accounts. Realtime is an
    # explicit option because Sarvam requires separate realtime subscription access.
    speech = sarvam.STTRealtime(language=lang) if os.getenv("SARVAM_REALTIME") == "true" else sarvam.STT(
        language=lang, model=os.getenv("LIVEKIT_STT_MODEL", "saaras:v4"), mode="codemix"
    )
    session = AgentSession(
        stt=speech,
        tts=sarvam.TTS(
            target_language_code=lang,
            model=os.getenv("LIVEKIT_TTS_MODEL", "bulbul:v3"),
            speaker=os.getenv("LIVEKIT_TTS_SPEAKER", "shubh"),
        ),
        vad=vad,
        conn_options=SessionConnectOptions(
            stt_conn_options=APIConnectOptions(max_retry=0, timeout=8),
            tts_conn_options=APIConnectOptions(max_retry=0, timeout=8),
        ),
        turn_handling=TurnHandlingOptions(
            turn_detection="vad",
            interruption={"mode": "vad"},
            endpointing={"min_delay": 0.65},
        ),
    )
    @session.on("metrics_collected")
    def record_metrics(event):
        # Metadata/timings only; no utterance, employer or wage content.
        metric = event.metrics
        logger.info("speech_metric type=%s duration=%s", metric.type, getattr(metric, "duration", None))

    @session.on("close")
    def close_session(_event):
        ctx.shutdown(reason="voice_session_closed")

    @session.on("error")
    def failed_session(event):
        if not getattr(event.error, "recoverable", False):
            ctx.shutdown(reason="speech_unavailable")

    async def expire():
        await asyncio.sleep(300)
        ctx.shutdown(reason="session_limit")

    expiry = asyncio.create_task(expire())
    async def cleanup():
        expiry.cancel()
        await asyncio.gather(expiry, return_exceptions=True)
    ctx.add_shutdown_callback(cleanup)
    await session.start(room=ctx.room, agent=NotebookVoice(ctx, identity), room_options=room_io.RoomOptions(close_on_disconnect=True), record=False)
    await ctx.room.local_participant.perform_rpc(destination_identity=identity, method="sakshi.ready", payload="ready", response_timeout=5)


if __name__ == "__main__":
    cli.run_app(server)

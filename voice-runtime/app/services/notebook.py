"""Sakshi bridge over Voice-Starter's authenticated workbench/session lifecycle.

Only the SDK/user-input path can begin a turn. Tools cannot supply raw user text,
confirm approval, mutate records, or choose the linked actor.
"""

import asyncio
import json
import logging
from uuid import uuid4

from livekit import rtc

from app.tools.base import ToolFailure

MAX_BYTES = 15000


class NotebookBridge:
    def __init__(self, room, identity):
        self.room, self.identity = room, identity
        self.turn_id = None
        self.closed = False
        self.lock = asyncio.Lock()

    async def call(self, action, **fields):
        if self.closed:
            raise ToolFailure("closed", "The notebook session ended.")
        raw = json.dumps({"action": action, **fields}, ensure_ascii=False)
        if len(raw.encode()) > MAX_BYTES:
            raise ToolFailure("too_large", "Ask about fewer employers at once.")
        try:
            response = await self.room.local_participant.perform_rpc(
                destination_identity=self.identity,
                method="sakshi.notebook",
                payload=raw,
                response_timeout=8,
            )
            if self.closed:
                raise ToolFailure("closed", "The notebook session ended.")
            if len(response.encode()) > MAX_BYTES:
                raise ValueError
            result = json.loads(response)
            if not isinstance(result, dict) or result.get("error"):
                raise ValueError
            return result
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logging.getLogger("sakshi.voice").warning(
                "notebook_rpc_failed type=%s code=%s",
                type(error).__name__,
                getattr(error, "code", None),
            )
            raise ToolFailure(
                "notebook_unavailable",
                "Check the notebook on screen. No successful save is assumed.",
            ) from None

    async def begin_turn(self, text):
        if not isinstance(text, str) or not text.strip() or len(text) > 1000:
            raise ValueError("Invalid user input")
        self.turn_id = str(uuid4())
        return await self.call("turn", turnId=self.turn_id, text=text)

    async def context(self, **options):
        return await self.call("context", **options)

    async def command(self, command, call_id):
        if not self.turn_id:
            raise ToolFailure(
                "no_turn", "Wait for a user request before preparing an action."
            )
        turn_id = self.turn_id
        async with self.lock:
            if turn_id != self.turn_id:
                raise ToolFailure("stale_turn", "The user has moved to a new request.")
            return await self.call(
                "command", turnId=turn_id, callId=call_id, command=command
            )

    def close(self):
        self.closed = True
        self.turn_id = None


async def prepare_turn(bridge, session, text):
    result = await bridge.begin_turn(text)
    if result.get("consumed"):
        say = result.get("reply", {}).get("say", "")
        if say:
            session.say(say, allow_interruptions=True)
        return True
    return False


def install_notebook_rpc(ctx, session, agent, bridge):
    """Extend the reused workbench bridge; linked actor checks follow its contract."""

    def linked(data):
        if data.caller_identity != bridge.identity or bridge.closed:
            raise rtc.RpcError(2001, "Caller is not the linked notebook participant")

    @ctx.room.local_participant.register_rpc_method("voice.text")
    async def text_input(data):
        linked(data)
        try:
            value = json.loads(data.payload)
            if (
                set(value) != {"text"}
                or not isinstance(value["text"], str)
                or not 0 < len(value["text"]) <= 1000
            ):
                raise ValueError
        except (TypeError, ValueError):
            raise rtc.RpcError(2002, "Invalid text input") from None
        # Serialize admission, not the native reply. New speech can interrupt it.
        async with bridge.lock:
            await session.interrupt(force=False)
            if not await prepare_turn(bridge, session, value["text"]):
                session.generate_reply(user_input=value["text"])
        return json.dumps({"accepted": True})

    @ctx.room.local_participant.register_rpc_method("voice.readback")
    async def readback(data):
        linked(data)
        try:
            value = json.loads(data.payload)
            if (
                set(value) != {"text"}
                or not isinstance(value["text"], str)
                or not 0 < len(value["text"]) <= 4000
            ):
                raise ValueError
        except (TypeError, ValueError):
            raise rtc.RpcError(2002, "Invalid readback") from None
        session.say(value["text"], allow_interruptions=True)
        return json.dumps({"accepted": True})

    async def cleanup():
        bridge.close()
        for method in ("voice.text", "voice.readback"):
            ctx.room.local_participant.unregister_rpc_method(method)

    ctx.add_shutdown_callback(cleanup)

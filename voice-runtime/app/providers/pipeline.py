"""Vendor-independent composition using LiveKit's native session and adapters."""

from dataclasses import replace

from livekit.agents import (
    AgentSession,
    APIConnectOptions,
    SessionConnectOptions,
    TurnHandlingOptions,
    llm,
    stt,
    tts,
)
from livekit.agents.stt import StreamAdapter
from livekit.plugins import silero

from app.config.settings import Settings
from app.providers.factory import create_llm, create_stt, create_tts
from app.providers.registry import ProviderError


def create_session(
    settings: Settings,
    *,
    keyterms: tuple[str, ...] = (),
    input_enabled: bool = True,
    output_enabled: bool = True,
) -> AgentSession:
    vad = None
    speech = None
    if input_enabled:
        vad = silero.VAD.load(activation_threshold=0.3)
        speech = create_stt(settings.stt, keyterms=keyterms)
        if settings.require_interim and not speech.capabilities.interim_results:
            raise ProviderError("Installed STT plugin does not support interim results")
        if not speech.capabilities.streaming:
            if not settings.allow_batch_stt:
                raise ProviderError("Batch STT requires STT_ALLOW_BATCH=true")
            # This segments utterances; it does NOT make Whisper natively streaming.
            speech = StreamAdapter(stt=speech, vad=vad)
    language_model = create_llm(
        replace(
            settings.llm, completion_tokens=settings.observability.llm_completion_tokens
        )
    )
    synthesis = create_tts(settings.tts) if output_enabled else None
    options = settings.observability
    # Native adapters retain streaming/cancellation and partial-output guards.
    for fallback in settings.fallbacks:
        if (fallback.category == "stt" and not input_enabled) or (
            fallback.category == "tts" and not output_enabled
        ):
            continue
        if fallback.category == "stt":
            backup = create_stt(fallback)
            if not backup.capabilities.streaming or (
                settings.require_interim and not backup.capabilities.interim_results
            ):
                raise ProviderError("Fallback STT capabilities are incompatible")
            speech = stt.FallbackAdapter(
                [speech, backup],
                max_retry_per_stt=0,
                attempt_timeout=options.provider_timeout,
            )
        elif fallback.category == "llm":
            language_model = llm.FallbackAdapter(
                [
                    language_model,
                    create_llm(
                        replace(
                            fallback, completion_tokens=options.llm_completion_tokens
                        )
                    ),
                ],
                max_retry_per_llm=options.llm_fallback_retries,
                attempt_timeout=options.llm_timeout,
                retry_on_chunk_sent=False,
                # Once a provider succeeds, keep using it in this conversation.
                # A recovered primary must not add another timeout/retry cycle
                # before every follow-up or intermediate tool result.
                sticky=True,
            )
        else:
            synthesis = tts.FallbackAdapter(
                [synthesis, create_tts(fallback)], max_retry_per_tts=0
            )

    def connection(category):
        return APIConnectOptions(
            max_retry=(
                0
                if category == "llm"
                or any(f.category == category for f in settings.fallbacks)
                else options.provider_retries
            ),
            timeout=options.llm_timeout
            if category == "llm"
            else options.provider_timeout,
            retry_interval=0.5,
        )

    return AgentSession(
        # Context + original-history + revision + final review can require more
        # than the SDK's three default tool steps. This is a ceiling, not extra
        # inference scheduled for ordinary replies; the native loop still owns it.
        max_tool_steps=8,
        stt=speech,
        llm=language_model,
        tts=synthesis,
        conn_options=SessionConnectOptions(
            stt_conn_options=connection("stt"),
            llm_conn_options=connection("llm"),
            tts_conn_options=connection("tts"),
            max_unrecoverable_errors=2,
        ),
        vad=vad,
        **(
            {
                "turn_handling": TurnHandlingOptions(
                    turn_detection=settings.turn_detection,
                    # Wait for notebook admission before reserving model quota.
                    preemptive_generation={"enabled": False},
                    interruption={"mode": "vad"},
                    endpointing={
                        "min_delay": 0 if settings.turn_detection == "stt" else 0.5
                    },
                )
            }
            if input_enabled
            else {}
        ),
    )

"""Offline Sarvam configuration and wire compatibility; no provider calls."""

import asyncio
import json
from types import SimpleNamespace

import httpx2 as httpx
import pytest
from livekit.agents import APIConnectOptions, function_tool, llm

from app.config.settings import Settings
from app.providers.factory import create_llm
from app.services import llm_budget


def settings(profile, **overrides):
    return Settings.from_env({
        "USE_CASE": "sakshi", "VOICE_PROFILE": profile,
        "LIVEKIT_URL": "ws://127.0.0.1:7880", "LIVEKIT_API_KEY": "devkey",
        "LIVEKIT_API_SECRET": "secret", "SARVAM_API_KEY": "test-key",
        "GROQ_API_KEY": "test-key", "LLM_TOKENS_PER_MINUTE": "8000",
        **overrides,
    })


def test_profile_preserves_speech_and_has_an_independent_budget():
    groq = settings("sakshi_sarvam_groq")
    sarvam = settings("sakshi_sarvam_sarvam", SARVAM_LLM_TOKENS_PER_MINUTE="100000")
    assert sarvam.stt == groq.stt and sarvam.tts == groq.tts
    assert sarvam.turn_detection == groq.turn_detection
    assert sarvam.llm.model == "sarvam-105b-conversations"
    assert sarvam.observability.tokens_per_minute("sarvam") == 100000
    assert groq.observability.tokens_per_minute("groq") == 8000
    assert not sarvam.fallbacks


def test_alternative_model_uses_existing_override_mechanism():
    config = settings("sakshi_sarvam_sarvam", VOICE_PROFILE_ALLOW_OVERRIDES="true", LLM_MODEL="sarvam-105b")
    assert config.llm.model == "sarvam-105b"


@pytest.mark.parametrize("model", ["sarvam-105b-conversations", "sarvam-105b"])
def test_native_stream_preserves_tools_usage_and_sarvam_request_fields(monkeypatch, model):
    async def check():
        async def response_hook(_response):
            pass

        monkeypatch.setattr(llm_budget, "provider_budget", lambda _: SimpleNamespace(response=response_hook))

        def respond(request):
            body = json.loads(request.content)
            assert request.url.path == "/v1/chat/completions"
            assert request.headers["api-subscription-key"] == "test-key"
            assert body["model"] == model and body["stream"] is True
            assert body["max_tokens"] == 768
            assert not {"max_completion_tokens", "stream_options", "service_tier", "reasoning_effort", "chat_template_kwargs"} & body.keys()
            assert body["tools"][0]["function"]["name"] == "notebook_command"
            assert any(m["role"] == "tool" and m["tool_call_id"] == "prior" for m in body["messages"])
            chunks = [
                {"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "next", "type": "function", "function": {"name": "notebook_command", "arguments": '{"operation":"query_balance"}'}}]}}]},
                {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]},
                {"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 3, "total_tokens": 13}},
            ]
            wire = "".join("data: " + json.dumps({"id": "mock", "object": "chat.completion.chunk", "created": 0, "model": model, **chunk}) + "\n\n" for chunk in chunks)
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=wire + "data: [DONE]\n\n")

        original_client = httpx.AsyncClient
        class MockClient(original_client):
            def __init__(self, **kwargs):
                super().__init__(transport=httpx.MockTransport(respond), **kwargs)

        monkeypatch.setattr(httpx, "AsyncClient", MockClient)
        config = settings("sakshi_sarvam_sarvam", VOICE_PROFILE_ALLOW_OVERRIDES="true", LLM_MODEL=model)
        provider = create_llm(config.llm)

        @function_tool
        async def notebook_command(operation: str):
            """Read a notebook fact."""
            return operation

        chat = llm.ChatContext()
        chat.add_message(role="user", content="What is pending?")
        chat.items.extend([
            llm.FunctionCall(call_id="prior", name="notebook_command", arguments='{"operation":"query_balance"}'),
            llm.FunctionCallOutput(call_id="prior", name="notebook_command", output="500", is_error=False),
        ])
        try:
            async with provider.chat(chat_ctx=chat, tools=[notebook_command], conn_options=APIConnectOptions(max_retry=0, timeout=2)) as stream:
                chunks = [chunk async for chunk in stream]
            assert any(chunk.usage and chunk.usage.total_tokens == 13 for chunk in chunks)
            assert any(chunk.delta and chunk.delta.tool_calls for chunk in chunks)
        finally:
            await provider.aclose()
        assert provider._client.is_closed

    asyncio.run(asyncio.wait_for(check(), timeout=15))

"""Native LiveKit LLMs retain streamed chunks, tool calls and metrics."""

from livekit.agents.llm import LLM

from app.config.settings import ProviderConfig


def openai_compatible(config: ProviderConfig) -> LLM:
    import httpx2 as httpx
    from livekit.plugins import openai
    from openai import AsyncClient

    from app.services.llm_budget import provider_budget

    # Read only structural quota headers before the native plugin maps errors.
    # The native SDK still owns streaming, metrics, cancellation and tool parsing.
    client = AsyncClient(
        api_key=config.api_key,
        base_url=config.base_url,
        max_retries=0,
        http_client=httpx.AsyncClient(
            event_hooks={"response": [provider_budget(config).response]},
            timeout=httpx.Timeout(connect=8, read=8, write=8, pool=8),
        ),
    )

    class QuotaLLM(openai.LLM):
        async def aclose(self):
            await super().aclose()
            await client.close()

    options = {}
    if config.reasoning_effort:
        options["reasoning_effort"] = config.reasoning_effort
    if config.clear_thinking is not None:
        options["extra_body"] = {
            "chat_template_kwargs": {"clear_thinking": config.clear_thinking}
        }
    return QuotaLLM(
        api_key=config.api_key,
        model=config.model,
        base_url=config.base_url,
        client=client,
        max_completion_tokens=config.completion_tokens,
        **options,
    )


def gemini(config: ProviderConfig) -> LLM:
    from livekit.plugins import google

    return google.LLM(api_key=config.api_key, model=config.model, vertexai=False)


def sarvam(config: ProviderConfig) -> LLM:
    import httpx2 as httpx
    from livekit.plugins import sarvam as plugin
    from openai import AsyncClient
    from openai.resources.chat.completions import AsyncCompletions

    from app.services.llm_budget import provider_budget

    class SarvamCompletions(AsyncCompletions):
        async def create(self, **kwargs):
            # LiveKit 1.8.12's shared stream injects stream_options AFTER the
            # Sarvam plugin filters its chat arguments. Filter at the SDK boundary
            # instead; native streaming/tool parsing/cancellation stay unchanged.
            for field in ("stream_options", "max_completion_tokens", "service_tier"):
                kwargs.pop(field, None)
            return await super().create(**kwargs)

    client = AsyncClient(
        api_key=config.api_key,
        base_url=config.base_url or "https://api.sarvam.ai/v1",
        max_retries=0,
        default_headers={"api-subscription-key": config.api_key},
        http_client=httpx.AsyncClient(
            event_hooks={"response": [provider_budget(config).response]},
            timeout=httpx.Timeout(connect=8, read=8, write=8, pool=8),
        ),
    )
    client.chat.completions = SarvamCompletions(client)

    class QuotaSarvamLLM(plugin.LLM):
        async def aclose(self):
            await super().aclose()
            await client.close()

    # Both supported models accept /v1; Conversations requires it. No Groq
    # reasoning/chat-template options or max_completion_tokens are forwarded.
    return QuotaSarvamLLM(
        api_key=config.api_key,
        model=config.model,
        base_url=str(client.base_url),
        client=client,
        max_tokens=config.completion_tokens,
    )

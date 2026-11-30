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

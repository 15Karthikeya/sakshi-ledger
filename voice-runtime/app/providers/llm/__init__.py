"""Native LiveKit LLMs retain streamed chunks, tool calls and metrics."""

from livekit.agents.llm import LLM

from app.config.settings import ProviderConfig


def openai_compatible(config: ProviderConfig) -> LLM:
    from livekit.plugins import openai

    options = {}
    if config.reasoning_effort:
        options["reasoning_effort"] = config.reasoning_effort
    if config.clear_thinking is not None:
        options["extra_body"] = {
            "chat_template_kwargs": {"clear_thinking": config.clear_thinking}
        }
    return openai.LLM(
        api_key=config.api_key, model=config.model, base_url=config.base_url,
        **options,
    )


def gemini(config: ProviderConfig) -> LLM:
    from livekit.plugins import google

    return google.LLM(api_key=config.api_key, model=config.model, vertexai=False)

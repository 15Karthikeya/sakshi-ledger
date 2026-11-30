"""Native provider reliability controls; no unused remote telemetry exporters."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ObservabilitySettings:
    # Keep the composition interface and established performance defaults.
    provider_retries: int = 0
    provider_timeout: float = 8
    llm_fallback_retries: int = 0
    llm_timeout: float = 8
    llm_context_tokens: int = 4000
    llm_completion_tokens: int = 768
    llm_tokens_per_minute: int = 8000
    sarvam_llm_tokens_per_minute: int = 120000
    sarvam_llm_context_tokens: int = 12000

    def context_tokens(self, provider: str) -> int:
        return self.sarvam_llm_context_tokens if provider == "sarvam" else self.llm_context_tokens

    def tokens_per_minute(self, provider: str) -> int:
        return self.sarvam_llm_tokens_per_minute if provider == "sarvam" else self.llm_tokens_per_minute

    @classmethod
    def from_env(cls, env):
        def number(key, default, low, high):
            try:
                value = float(env.get(key, default))
                if not low <= value <= high:
                    raise ValueError
                return value
            except ValueError:
                raise ValueError(f"Invalid {key}") from None

        def integer(key, default, low, high):
            value = number(key, default, low, high)
            if not value.is_integer():
                raise ValueError(f"{key} must be an integer")
            return int(value)

        retries = number("PROVIDER_MAX_RETRIES", 0, 0, 3)
        if not retries.is_integer():
            raise ValueError("PROVIDER_MAX_RETRIES must be an integer")
        fallback_retries = number("LLM_FALLBACK_MAX_RETRIES", 0, 0, 3)
        if not fallback_retries.is_integer():
            raise ValueError("LLM_FALLBACK_MAX_RETRIES must be an integer")
        context = integer("LLM_CONTEXT_TOKENS", 4000, 1024, 128000)
        completion = integer("LLM_COMPLETION_TOKENS", 768, 256, 4096)
        sarvam_context = integer("SARVAM_LLM_CONTEXT_TOKENS", 12000, 1024, 32000)
        if completion >= sarvam_context:
            raise ValueError("LLM_COMPLETION_TOKENS must be below SARVAM_LLM_CONTEXT_TOKENS")
        if completion >= context:
            raise ValueError("LLM_COMPLETION_TOKENS must be below LLM_CONTEXT_TOKENS")
        return cls(
            provider_retries=int(retries),
            provider_timeout=number("PROVIDER_TIMEOUT_SECONDS", 8, 1, 60),
            llm_fallback_retries=int(fallback_retries),
            llm_timeout=number("LLM_TIMEOUT_SECONDS", 8, 1, 60),
            llm_context_tokens=context,
            sarvam_llm_context_tokens=sarvam_context,
            llm_completion_tokens=completion,
            llm_tokens_per_minute=integer("LLM_TOKENS_PER_MINUTE", 8000, 1024, 1000000),
            sarvam_llm_tokens_per_minute=integer("SARVAM_LLM_TOKENS_PER_MINUTE", 120000, 1024, 1000000),
        )

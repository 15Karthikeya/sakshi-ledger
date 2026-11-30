"""Native provider reliability controls; no unused remote telemetry exporters."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ObservabilitySettings:
    # Keep the composition interface and established performance defaults.
    provider_retries: int = 0
    provider_timeout: float = 8
    llm_fallback_retries: int = 0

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

        retries = number("PROVIDER_MAX_RETRIES", 0, 0, 3)
        if not retries.is_integer():
            raise ValueError("PROVIDER_MAX_RETRIES must be an integer")
        fallback_retries = number("LLM_FALLBACK_MAX_RETRIES", 0, 0, 3)
        if not fallback_retries.is_integer():
            raise ValueError("LLM_FALLBACK_MAX_RETRIES must be an integer")
        return cls(
            provider_retries=int(retries),
            provider_timeout=number("PROVIDER_TIMEOUT_SECONDS", 8, 1, 60),
            llm_fallback_retries=int(fallback_retries),
        )

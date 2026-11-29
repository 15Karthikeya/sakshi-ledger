"""Sakshi keeps business data in IndexedDB; remote persistence is not enabled."""

from dataclasses import dataclass


@dataclass(frozen=True)
class InfrastructureSettings:
    persistence_enabled: bool = False
    transcripts_enabled: bool = False
    redis_enabled: bool = False

    @classmethod
    def from_env(cls, env):
        if any(
            env.get(k, "false").strip().lower() not in ("", "false")
            for k in ("PERSISTENCE_ENABLED", "PERSIST_TRANSCRIPTS", "REDIS_ENABLED")
        ):
            raise ValueError(
                "Sakshi uses the device notebook; remote persistence is unsupported"
            )
        return cls()

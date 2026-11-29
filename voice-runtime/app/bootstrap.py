"""Sakshi composition of the reused Voice-Starter native tool loop."""

from app.agents.orchestrator import Orchestrator
from app.tools.notebook import notebook_tools
from app.usecases.base import apply_tool_policies
from app.usecases.registry import SAKSHI


def build_orchestrator(settings, bridge):
    return Orchestrator(
        use_case=SAKSHI,
        tool_definitions=apply_tool_policies(SAKSHI, notebook_tools(bridge)),
        allowlist=frozenset(settings.tool_allowlist),
        language=settings.stt.language,
    )

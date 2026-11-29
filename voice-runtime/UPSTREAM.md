# Voice-Starter reuse

Copied from Voice-Starter **main**, snapshot ea46b1911a3f0c186c3d092f9289c2f85fdf8d2d. No git history imported.

Sakshi now starts this engine internally through `npm run backend`; root `.env`
is shared backend configuration. `app/managed.py` supervises the existing SDK's
run/drain/close lifecycle; it is not another voice or inference implementation.
Unused exporter/MCP configuration fields were removed; provider reliability
settings and the native engine/catalog/tool boundaries are retained.

Retained engine files (adaptations are tracked by Sakshi git):
- `app/__init__.py`
- `app/agents/__init__.py`
- `app/agents/conversation.py`
- `app/agents/instructions.py`
- `app/agents/orchestrator.py`
- `app/agents/state_manager.py`
- `app/config/__init__.py`
- `app/config/catalogs.py`
- `app/config/infrastructure.py`
- `app/config/profiles.py`
- `app/config/providers.py`
- `app/config/settings.py`
- `app/config/validation.py`
- `app/observability/config.py`
- `app/providers/__init__.py`
- `app/providers/doctor.py`
- `app/providers/factory.py`
- `app/providers/llm/__init__.py`
- `app/providers/pipeline.py`
- `app/providers/registry.py`
- `app/providers/stt/__init__.py`
- `app/providers/tts/__init__.py`
- `app/providers/tts/groq.py`
- `app/providers/tts/nvidia.py`
- `app/services/workbench.py`
- `app/tools/__init__.py`
- `app/tools/base.py`
- `app/tools/confirmation.py`
- `app/tools/executor.py`
- `app/tools/permissions.py`
- `app/tools/presentation.py`
- `app/tools/registry.py`
- `app/usecases/base.py`
- `app/workbench/__init__.py`
- `app/workbench/contracts.py`

Provider catalogs, profile resolver (with Sakshi-specific profiles) and v1 workbench JSON contracts are retained.
Sakshi-specific composition, browser ledger tools, prompts and transport are local adaptations.
Demo screens, example use cases, MCP, PostgreSQL/Redis services, exporters and installers were not copied.
See VOICE_STARTER_LICENSE for the retained MIT notice.

Additional reused files: `app/cli.py`, `tests/test_tool_presentation.py`,
`tests/test_provider_reliability.py`, and frontend `components/voice/state.ts` plus
`lib/workbench/*` adapted under `src/voice/starter`. The generated validator was
converted from CommonJS exports to ES module exports for Vite; schema logic is unchanged.

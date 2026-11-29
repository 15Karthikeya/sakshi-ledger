# Managed Sakshi application architecture

Implementation-phase design, not a claim of tested runtime readiness. The Stitch
frontend and financial features are preserved. The final conversational phase is
described in [CONVERSATION.md](CONVERSATION.md).

## Boundaries

| Layer | Responsibility | Owns durable financial records? |
| --- | --- | --- |
| React UI | Screens, accessibility, consent, captions, draft controls, IndexedDB access | Via existing ledger service |
| Express application API | Token issuance, validation, same-origin/usage protections, static/offline serving | No |
| Node backend supervisor | Child-process ownership, setup checks, local readiness and shutdown | No |
| Python Voice-Starter engine | Native AgentSession, providers, tools, history, interruptions | No |
| Internal LiveKit | Local real-time media/signaling/data transport | No |
| Device notebook executor | Exact-paise calculations, proposal validation, confirmations, persistence | Yes |

Express and Python are retained as implementation components of **one managed
backend**. Migrating existing request/quota/security code into another language
would not eliminate Node frontend tooling and would add avoidable migration risk.
The parent supervisor has no STT, LLM, TTS or conversational execution loop.

WebRTC audio goes directly between browser and local internal media, rather than
being proxied as HTTP audio through Express. Authenticated notebook RPC remains the
existing bridge to device-owned data. No second inference pipeline was introduced.

## Entry points and ownership

- `npm run dev`: Vite only. Local API proxy follows root `PORT`.
- `npm run backend`: `scripts/backend.mjs`; launches API, media when needed, and
  `voice-runtime/app/managed.py` using the prepared Python environment.
- `npm run setup`: one-time, repeatable dependency/asset preparation. Not a test.

The supervisor holds an exclusive PID lock under ignored `.local/`. It rejects a
second active backend. A dead owner's lock is recoverable without killing a live
process. Port conflicts produce fixed failure reasons, never arbitrary PID kills.

It first starts the API so typed operation and health remain available even if
voice cannot start. It validates the selected providers with the offline resolver,
then authenticates the local media control API. An existing media service is
external-owned and is never terminated. Otherwise, the pinned compatible binary
is started using a generated loopback-only config. The worker health port must be
free: an unrelated Python worker is not silently reused.

Worker readiness uses the SDK's existing loopback `/` health endpoint, which
returns 503 before initial worker registration. It is not inferred from a process
being alive or a log string. Health is monitored after startup. SDK reconnection
behavior is retained; crashed workers do not trigger invisible session retries.

## Shutdown and failure

The parent withdraws readiness before shutdown. Python receives `shutdown` over
stdin, drains through the native SDK and closes its sessions/resources. EOF also
closes the worker if its parent crashes. The API closes through Node IPC, stops
accepting connections and bounds HTTP drain. Owned media stops last; externally
owned media is untouched. A bounded force-stop handles unresponsive owned children.
On Windows the media process is terminated after native sessions have closed;
Unix media also receives SIGTERM. Force termination is limited to owned PIDs/trees.

If voice startup fails, partial owned children are cleaned up, while the API stays
in degraded/local mode. Fix configuration/setup and restart the backend. If the
API exits, the supervisor closes its owned children. There is no endless restart
loop creating duplicate workers, captures or tool calls.

## Setup and configuration

Root `.env` is authoritative for both Node and Python. Process environment wins.
Setup migrates missing nonblank legacy worker values without replacing nonblank
root values. It never deletes the old private file or prints credentials. There is
one root `.env.example`; the duplicate worker example was removed.

Setup reuses the pinned LiveKit binary from `LIVEKIT_BINARY`, the local cache or
PATH. New official archives are SHA-256 checked before extraction. Python's lockfile
and project configuration are fingerprinted along with platform/architecture.
Normal backend startup does not install packages or download models. After changing
dependencies, rerun setup. Existing uv/download caches are reused.

Local media uses the configured base port and the next two TCP/UDP ports. API,
worker-health and media ports must not overlap. Managed services are loopback-only.
Public production voice/authentication is outside this development launcher.

## Provider selection retained

Catalogs, registry, profile resolution, factories, compatibility validation, native
streaming, Silero VAD, endpointing, cancellation, timeout/retry settings and fallback
adapters are retained from the integrated Voice-Starter implementation. No model
or performance default was changed by the supervisor.

For an optional backup category (`STT`, `LLM`, `TTS`), the existing resolver accepts
`<CATEGORY>_FALLBACK_PROVIDER`, `_MODEL`, `_API_KEY`, `_BASE_URL`, `_LANGUAGE`, and
`_VOICE`. Set `<CATEGORY>_FALLBACK_COMPATIBLE=true` only after reviewing language,
tool support, voice/model compatibility and provider consent. A fallback is never
silently selected by startup. Current pinned SDK support is documented separately.

## Health semantics

`/api/health` is local API liveness plus structured runtime readiness. It reports
media/worker states and ownership, provider credential presence, fixed failure
reasons and text/speech readiness. It contains no records, transcripts or secrets.
`inference: not_probed` is explicit: configuration/registration does not establish
paid model entitlement, speech accuracy, physical playback or measured latency.

Token issuance checks that the requested input/output stages are configured and
the worker/transport are ready. Text-only silent use does not require STT/TTS keys.
Text-only startup skips employer hints because STT is disabled; notebook tools
still fetch context on demand. Online turns now use the native LLM tool loop and
the device-owned NotebookState boundary; the parser remains offline-only.
Temporary discovery failures do not recreate the frontend voice kit or close a
healthy conversation. Text and speech readiness are consumed independently.

## Cleanup decisions

Removed the old Windows-only standalone installer and hand-maintained media YAML;
the shared setup path and private generated config replace them. Removed duplicate
worker env examples, unused `concurrently`/`cross-env` launch helpers, unused UI
legacy model flags, unconsumed MCP settings and unused cloud-telemetry options.
Retained the fail-closed infrastructure policy, native provider dependencies,
workbench contracts/tools, local fallback, and existing tests.

Dockerfile/Compose remain optional for their existing zero-key/static notebook
purpose. They are not mandatory development infrastructure or a full native voice
deployment. No cloud manifests, database service or new voice framework was added.

## Deferred verification

No tests, builds, linting, type checks, browser automation, service startup or live
provider calls were executed during this implementation phase. Existing tests
were not deleted. Existing transport/confirmation contract assertions have been
adapted to the new architecture, with additional state/authorization regression
coverage. Integration/lifecycle verification must be performed
when the user authorizes the later testing phase.

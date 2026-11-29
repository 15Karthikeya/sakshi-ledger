# Voice-Starter integration plan

Current lifecycle/setup is documented in [ARCHITECTURE.md](ARCHITECTURE.md).
Use the root `.env`, `npm run setup` once, and `npm run dev` + `npm run backend`.
The following records the engine integration boundaries; the earlier manual
multi-terminal startup and separate worker env example have been superseded.

Branch: refactor/voice-starter-foundation, based on feat/conversation-orchestrator.
Voice-Starter source: main only; files copied, no merge/cherry-pick/history import.

## Retain
Sakshi React screens, IndexedDB repositories, exact-paise ledger operations,
append-only corrections, duplicate checks, statements, practice isolation, offline
shell, native language messages and local deterministic parser.

## Reuse
Voice-Starter Python registry/catalog/profile/factory and AgentSession pipeline;
native MainAgent/Orchestrator, typed ToolRegistry/ToolExecutor, cancellation,
allowlists, workbench RPC/event contracts and session lifecycle fencing.

## Replace/redesign
The old transcript-only worker and per-turn Node model proxy are replaced by one
native session with contextual model history and typed notebook tools. Browser
ledger RPCs return authoritative records/calculations and draft state. No model
can call a save/approve tool. Confirmations use the actual captured user turn or
existing UI controls, and the same deterministic financial executor as offline use.
Proposal tools never parse a paraphrase of a model response as a user approval.

## Replaced and removed
voice-worker, old LiveVoiceSession transport, HTTP recorder/Sarvam adapters,
Node /api/stt, /api/tts, /api/interpret and the HybridResolver model loop.
Do not remove LiveKit client/server SDKs or the provider plugins used by the new runtime.
No starter demo UI, new database, MCP services or installer is included.
The custom energy endpoint was also removed: LiveKit/VAD owns cloud turn detection.
Browser speech remains only the no-key compatibility mode.

## Compatibility and checks
No-key typed operation and browser-native speech remain local compatibility modes;
they never start another cloud session. Cloud speech, LLM and TTS belong to the
single Voice-Starter pipeline. Validate Sarvam signatures/models in SDK 1.8.12 and
official docs. Test tool validation, confirmation replay/staleness, context,
corrections, interruption/disconnect, ledger persistence, offline shell and UI.
Live provider inference requires credentials; mocked checks must be labelled.


## Implemented boundaries

`voice-runtime/app/main.py` composes the copied provider pipeline and native
MainAgent/Orchestrator. Sakshi tools are explicitly allowlisted. AgentSession owns
LLM history and its native cancellable tool loop; no Node inference loop remains.
`src/voice/session.ts` adapts the starter lifecycle/workbench synchronization to
Sakshi's React/Vite shell, authenticates its agent, streams captions and fences
late callbacks. It is an application transport binding, not a speech engine.
`NotebookGateway` sends captured/typed user turns separately from model proposals.
`ConversationController` remains the deterministic notebook draft/confirmation
executor for both local parsing and native tools; it never runs a second model.

The browser owns authoritative records, exact arithmetic and durable command IDs.
The runtime's tool state/idempotency is ephemeral and is not advertised as durable
exactly-once financial storage. Native tools can only read or propose; actual
confirmation is handled on the device from the user input path. Invalid revisions
invalidate approval. Callback generations, turn IDs, call digests and notebook
locks reject stale/replayed/conflicting work. Large employer lists are searched
and paginated; raw transaction history is never included in model context.

Readback uses the same native session with microphone capture disabled. Caption
and audio completion are distinct: first audio uses actual media playback, not
RPC acknowledgement. Text-only sessions honor the existing read-aloud setting.
The core UI/domain/storage files were retained; no frontend redesign was added.

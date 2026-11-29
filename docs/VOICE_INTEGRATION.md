# Voice-Starter integration plan

Current lifecycle/setup is documented in [ARCHITECTURE.md](ARCHITECTURE.md).
The final conversation design is documented in [CONVERSATION.md](CONVERSATION.md).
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
can bypass the device financial executor. A model may interpret a response to a
review, but its tool request must match a device-issued review, later actual user
turn, exact full user input, draft identity/revision and ledger snapshot. Explicit
UI controls use the same ledger service.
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
`NotebookState` is the online device-owned financial state boundary. It never
interprets language. `ConversationController` is now explicitly the offline
compatibility parser/controller; its old online preflight/proposal entry points
were removed. It does not intercept native model turns.

The browser owns authoritative records, exact arithmetic and durable command IDs.
The runtime's tool state/idempotency is ephemeral and is not advertised as durable
exactly-once financial storage. Native tools read/propose and may interpret an
actual user's review response; the device validates its provenance and financial
state before committing. Invalid revisions
invalidate approval. Callback generations, turn IDs, call digests and notebook
locks reject stale/replayed/conflicting work. Large employer lists are searched
and paginated. Original transaction rows are disclosed only by explicit bounded
history/duplicate tools, so corrections can target real record IDs. Ordinary
context and save outcomes do not dump raw transaction rows.

Readback uses the same native session with microphone capture disabled. Caption
and audio completion are distinct: first audio uses actual media playback, not
RPC acknowledgement. Text-only sessions honor the existing read-aloud setting.
The completed Stitch UI and core domain/storage implementation remain in place;
conversation controls were corrected without another visual redesign.

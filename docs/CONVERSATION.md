# Sakshi conversation boundaries

Implementation on `redesign/stitch-frontend`. The last verified baseline is
`9e0535e`; the final action/presentation refinement after it has **not** been
executed, built or tested, as requested. Live voice quality, browser behavior and
latency remain unverified.

## Flow

Consented speech follows STT → native AgentSession LLM/tool loop → notebook tools
→ native response/TTS. Consented typing enters that same session directly, without
STT. There is no classifier, parallel model request, phrase router or online parser.
The managed API/Python/local LiveKit startup remains unchanged in structure:
`npm run dev` and `npm run backend`, with `npm run setup` when preparation is needed.
Root `.env` remains the configuration source; credentials remain server-side.

The three important boundaries are:

- `voice-runtime/app/main.py` and `services/notebook.py`: trusted user admission,
  native history, linked-participant RPC, state snapshots, recovery and idle cleanup.
- `src/conversation/notebookGateway.ts`: separate user-turn and model-proposal
  envelopes, cancellation generations, bounded disclosure and retry deduplication.
- `src/conversation/notebookState.ts`: device-owned draft/task state, review
  capabilities, exact financial queries and deterministic ledger authorization.

`ConversationController` and the deterministic parser are retained for explicitly
labelled offline compatibility. Their old online preflight/proposal paths are
removed. Offline vocabulary is limited; it is not represented as equivalent to an
LLM. A failed online request never silently switches into local interpretation.

## Logical conversation versus transport

Connectivity, microphone capture and audio output are independent. Muting disables
capture without ending text connectivity. Typing interrupts obsolete native replies.
Text-only credentials cannot publish a microphone: an explicitly requested upgrade
uses a new native room, rehydrates the logical conversation, and leaves the device's
financial state in place. No microphone is activated by typing or recovery.

Discovery health affects new connection readiness, not ownership of an active
session. The voice kit is stable across health polls. Speak remains mounted during
navigation; manual disclosure and unsent text survive tab changes. Hidden documents
mute the microphone rather than discarding the conversation. Language/practice
changes still close the old transport to avoid mixing languages or notebooks.

LiveKit handles transient transport reconnection. If a room/worker ends, the next
explicit retry reconnects and restores context; there is no automatic microphone
restart or loop creating replacement workers. Failed sends retain their text and
stable input ID. Already admitted IDs are acknowledged without duplicate work;
an unanswered final user input can be resumed after recovery.

## Request and response receipts

The device tracks submitted, accepted, processing, awaiting clarification,
awaiting authorization, completed, interrupted, failed and uncertain requests.
Admission never means completion. A cleared composer does not discard an unanswered
request: an explicit continuation uses the same input ID and first reconciles
authorized command IDs against the ledger. Repeated admission does not generate
another reply. There is no automatic financial retry or silent offline reinterpretation.

The worker captures the originating turn synchronously when the native
`speech_created` event provides a `SpeechHandle`. It stamps the native transcription
stream with that turn and handle ID, and checkpoints the handle's final assistant
items and interruption status. Caption segments update one response in place;
the final checkpoint takes precedence over delayed fragments. Untagged readback
cannot enter conversational history. Memory ordering uses input order and native
response parts, rather than wall-clock timestamps or callback arrival order.

Review preparation is separate from presentation. Save becomes available only
after all displayed financial fact blocks have intersected the visible conversation
viewport, or the controlled native review segment has completed successful audio
playout with output enabled throughout and audible browser playback available.
The segment is bound to the exact review ID/revision and originating turn; no
substring comparison with model text is used. Native `say` replaces the model's
review continuation, rather than playing a second review or using another TTS engine.
An interrupted or partial readout alone cannot authorize a review. These signals
establish presentation, not proof of human attention or semantic approval.
One authoritative review distinguishes `canSave` for UI authorization in its
originating turn from `canRespond` for interpreting the next actual user response.
Starting input withdraws UI actions immediately. The view and UI executor use the
same action projection. Queries preserve unfinished financial tasks without showing
their controls, cancelled cards disappear, and saved receipts have no actions.
Complete preparation/revision proposals automatically review in the same tool call;
the former `reviewWhenReady` hint remains accepted for wire compatibility only.
No additional classification or summarization model was introduced.

## Bounded memory

The browser's logical notebook session keeps the most recent twenty user turns and
their assistant responses, bounded to 160 messages and 2,000 characters per memory
message. It is independent of the visible 60-message chat window. The native active
history is bounded to 160 items; tool-heavy turns may consume more items than ordinary
conversation. Original native assistant item IDs and interruption flags are retained.
Older tool call/output pairs are compacted while retaining conversational messages
from recent turns and the latest four turns' tool details. The native tool-step
ceiling is eight: original-record lookup plus revision and review can exceed the
SDK's default three steps. It adds no mandatory inference to simple replies.
Recovery pages history within RPC byte limits and uses native ChatContext messages.
There is no transcript database, vector service or extra summarization inference.

Longer-lived structured context retains draft identities/revisions, unfinished
tasks, missing fields, the recent employer reference and previous query scope.
Each admitted turn replaces the old device-state checkpoint rather than accumulating
contradictory state instructions. Employer lists and explicitly requested record
history are paged. Current balances always come from ledger queries, never memory.

State is in memory for the current application session. A full page reload loses
unsaved drafts/conversation, while existing IndexedDB records remain durable.
There is a maximum of sixteen unfinished drafts. Terminal draft metadata is bounded.

## Drafts and authorization

One draft has one stable ID and a monotonically increasing revision. Repeating a
full sentence to supply missing information must use `revise_entry`; it updates all
changed fields together. No-op updates preserve the revision. A second unfinished
intention requires explicit `newTask`; the default cannot accidentally create a
second incomplete card. The model may resume/cancel tasks by ID/revision. Clearing
an incorrectly recognized payment is a typed field operation, not a negation regex.

`review_entry` first checks missing/ambiguous information and possible duplicates,
then returns the final localized financial review and a device-generated review ID.
Creating a newly named employer is included in that final authorization, rather
than requiring an extra name-confirmation exchange. It is not persisted beforehand.
The online notebook and limited offline controller both pass the proposed employer
to the existing ledger commit. IndexedDB writes the employer and all financial
rows in one transaction across both stores; an aborted write leaves neither behind.
Cancelling a review does not create an employer. Existing exact names/aliases are
resolved before insertion. Stable operation IDs remain the recovery identity.

The LLM interprets a natural response with `respond_to_review`. That request is not
an unrestricted save command. The device requires:

1. A review offered before the current actual SDK/client user turn.
2. The exact draft ID, revision and one-use review ID.
3. Evidence equal to the entire captured user input, not a selected approval word.
4. A review no older than two minutes and no intervening query, correction,
   malformed proposal, cancellation, superseding input or connection reset.
5. An unchanged ledger snapshot under the existing exclusive-write lock.

The on-screen Save control supplies explicit user authorization through the same
revision, freshness, ledger and idempotency checks. Read-only queries need no review.
Unknown/duplicate records require a focused decision before a final review.
Corrections/reversals reference actual original record IDs and remain append-only.
Decimal-to-paise conversion, overflow/date validation, duplicate checks, IndexedDB
transactions and durable command IDs remain deterministic.

Meaning cannot be mathematically inferred from a transcript without interpretation:
the configured LLM is trusted to interpret the user's full response, including
negation, mixed languages and ambiguity. The device enforces provenance/scope, not
a dictionary of approval phrases. Model errors and STT errors remain possible;
the explicit review and Save button provide a visible alternative. Natural-language
authorization therefore needs adversarial multilingual evaluation before release.

## Interruption and uncertain writes

Tool requests carry the originating turn ID rather than inheriting whichever turn
happens to be current when a delayed call executes. New admission aborts older
cancellable proposals, and device generation checks run after asynchronous reads
and before draft mutation. Streaming captions update in place; an older response
generation cannot continue appending after a newer turn is admitted.

Native streaming, VAD, endpointing, false-interruption handling, speech cancellation,
audio buffering, playback, model factories and provider fallbacks remain in use.
No alternative audio engine or inference loop was added.

After an authorized ledger write crosses its commit boundary, capture interruption
does not roll it back. It completes with the stable draft command ID. Recovery
reconciles that ID against actual records before presenting state. An RPC timeout
does not mean cancelled or saved; the tool reports an unconfirmed outcome and must
inspect current state. Delete-all waits for previously admitted writes to settle.

## UI behavior

The Stitch appearance is preserved. The first interaction expands the panel;
manual collapse is respected until the user opens it. Streaming does not reset the
user's scroll position; near-bottom following and jump-to-latest remain available.
Typing stays editable while thinking/speaking. An RPC admission acknowledgement,
not a click, clears the matching composer text. Later edits are not cleared by an
older acknowledgement. Microphone controls represent capture separately from
connected, ready, thinking, speaking, interrupted, reconnecting and unavailable.
Text-only connectivity never claims to be listening.

## Final integration round

`origin/main` at `1a2413e` was merged into `fix/native-voice-reliability` without
conflicts. Its financial/recovery/mobile/receipt changes were already present in
the common ancestor `7500c4a`; the main-only change was the PR merge itself.
Docker host advertisement, UDP/TCP bindings and portable launchers are retained.

Source inspection found that the online path created employers before financial
persistence, and the offline path still separately approved/created employers.
Those paths now use the atomic commit described above. A verified save is terminal
only with explicit `finalResponse=true` and no unfinished notebook tasks. An omitted
or false flag preserves model continuation, including for intentions not prepared
yet; pending tasks from other turns also prevent terminal delivery. Explicit Save stays on the
validated device path and may read back the persisted result without inference.

A visibility callback could attempt presentation while input was pending and
never observe another intersection afterward. Presentation observation now restarts
when notebook state changes. Native generation checkpoints superseded by controlled
review/receipt speech are retired. Late starts cannot reset a presented review to
processing; interrupted controlled reviews require a fresh review. The UI derives
awaiting/saving and connection states without replacing the visual design.

Local fallback replies now permit native interruptions; new transcripts are no
longer discarded while local playback is active. Interrupted/inaudible playback
still cannot authorize a financial save. A cooldown deadline travels to the device;
on a new input after that deadline, with no local draft pending, the existing
native model resumes automatically. No completed intention is replayed. A bounded
recent-memory snapshot accompanies the handoff; older context remains available
through existing notebook history tools. Manual collapse and scroll anchoring remain
independent of conversation memory.

### Remaining typed transport boundary

Typed online input still calls `startLive(true)` and the existing `voice.text` RPC.
It needs no microphone consent or publication, but it does require a LiveKit
connection. `/api/voice-session` issues transport credentials; it is not an HTTP
model-generation endpoint. The Python session calls the browser's capability-scoped
`sakshi.notebook` RPC for context, tools, authorization and persistence.

Making typing fully transport-independent therefore needs an authenticated duplex
browser/backend bridge, worker-session routing/cancellation and the same notebook
capability guarantees around the existing shared Python orchestration. Adding a
second Node LLM executor or sending financial state through an unprotected endpoint
would break those boundaries. This round leaves that limitation explicit rather
than adding a conflicting financial or model path. A LiveKit connection failure
can still block online typing; the typed input and bounded recovery are retained,
and limited offline assistance remains available with its existing disclosure.

Validation for this round is TypeScript compilation, Python syntax parsing and Git
diff review only. Focused regression cases were added/updated but not executed.
No unit/Playwright suites, provider inference or Docker builds were run; earnings,
payments, interruption, visibility, rate-limit handoff and Docker audio still need
the planned end-to-end verification.

Changed files in this round:

- `src/domain/ledger.ts`, `src/domain/ledgerService.ts` and
  `src/storage/repository.ts`: proposed-employer validation and atomic storage.
- `src/conversation/controller.ts`: one offline financial review, deferred employer
  creation and standalone approval checks.
- `src/conversation/notebookState.ts`: review lifecycle, verified receipt text,
  reconciliation and bounded recent-memory retrieval.
- `src/conversation/notebookGateway.ts`: terminal save delivery, controlled-review
  interruption checks and safe return from temporary local assistance.
- `src/ui/Speak.tsx`: review visibility retries, connection/status precedence,
  direct-save readback, stale submission guards and manual collapse.
- `voice-runtime/app/main.py` and `voice-runtime/app/services/notebook.py`:
  cooldown propagation, barge-in and native response checkpoint ownership.
- `tests/conversation.test.ts`, `tests/storage.test.ts`,
  `tests/voice-recovery.test.ts`, `tests/browser/app.spec.ts`,
  `voice-runtime/tests/test_response_receipts.py` and
  `voice-runtime/tests/test_sakshi.py`: regression cases/expectations for later use.
- `README.md` and this document: integration status, validation and limitations.

## Verification and remaining limits

The preceding reliability phase at `9e0535e` passed `npm run build`, 124 focused TypeScript
tests across eight files, and 16 Python tests in `test_sakshi.py` and
`test_response_receipts.py`. Existing tests were retained. Review fixtures now
explicitly simulate presentation rather than equating generation with consent.
Python ran outside the sandbox because Windows asyncio's local socket-pair creation
blocked inside it. No real provider inference was involved. Vite reports a voice
chunk larger than 500 kB; this is a warning, not a build failure.

Coverage includes review expiry/supersession/presentation, stable draft revisions,
lost acknowledgements, uncertain persisted writes, duplicate admission, late response
provenance, native interruption receipts, capture permission races, output-only
transport upgrades, append-only financial operations and offline conversation rules.
The DOM scroll anchor and visual presentation observer still require browser testing.

The final refinement updates regression code for review ownership, immediate action
withdrawal, query/cancellation visibility, native controlled review playout, disabled
output and interrupted/muted playback. These updated tests were **not executed**.
Corrupted question-mark strings in Speak's Telugu/Hindi controls and recovery messages
were replaced with actual localized text. Native-language wording still needs user review.

Before end-to-end testing, exercise a complete entry and explicit Save; a correction
while an old review is visible; a balance question with an unfinished task; cancellation;
review expiry; text-only output with the panel collapsed; interrupted and blocked audio;
disconnect after acknowledgement; uncertain-write reconciliation; switching practice
notebooks while a send is pending; and reading older messages while new text arrives.

Further verification must cover:

- Existing domain, storage, offline, statement/PDF, localization and practice suites.
- Gateway/state tests for revisions, full-sentence corrections, stale approval,
  duplicate decisions, current balances, append-only correction/reversal and races.
- Native mocked RPC/session tests, transport upgrade, mute/unmute, lost-ack retries,
  reconnection, idle expiry, health polling and teardown without microphone leaks.
- Browser keyboard/mobile flows, scrolling during streaming, navigation disclosure,
  text preservation, accessible controls and explicit offline switching.
- Consented Sarvam/Groq and alternative provider end-to-end sessions: Telugu,
  Hindi, English, Romanized input, code-switching, ambiguous approvals, denied
  payments, interruptions, provider failures and actual measured audio latency.

No production-readiness or multilingual-accuracy claim should precede those checks.

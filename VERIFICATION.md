# Main integration and financial safeguards - 29 November 2026

- Merged main's payment-denial, exact-amount duplicate, ambiguous-choice and Web Locks compatibility fixes into the Voice-Starter architecture. Preserved both branches' changes when resolving controller and browser-test conflicts.
- Added native notebook-tool regressions for denying a model-proposed payment and refusing to skip a different-amount duplicate. Native LLM understanding remains in AgentSession; the shared device executor enforces financial safety.
- All 169 TypeScript tests passed; production build passed. The existing 25 browser scenarios passed. Main's additional denial/save/reload scenario passed after adapting its assertions to the current draft UI (26 scenarios verified in total).
- Python runtime was unchanged by this merge; its prior 49 tests and lint checks remain the applicable verification. Live provider speech quality and physical latency remain unverified as described below.

---

# Voice-Starter architecture integration — 29 November 2026

This section supersedes the earlier voice architecture and verification counts below.

- Local branch: `refactor/voice-starter-foundation`, created from `feat/conversation-orchestrator` at `2adf36bd1d641ed31760b64d8fca62c816d3e139`.
- Reused Voice-Starter main snapshot `ea46b1911a3f0c186c3d092f9289c2f85fdf8d2d` by copying/adapting code, without importing commits or history. Provenance and MIT notice are retained under `voice-runtime`.
- One native AgentSession owns configurable STT/LLM/TTS, conversational history, interruption and tool execution. Removed the transcript-only worker, custom cloud recorder, REST speech adapters and Node model loop. Browser speech/local parsing remain the existing no-key compatibility mode.
- Financial tools read or propose only. Actual user confirmation passes through the existing device financial executor. Exact-paise calculations, IndexedDB, duplicate checks, corrections, statements, practice isolation, offline shell and existing screens remain in Sakshi.
- TypeScript: 162 tests passed across 12 suites, including contextual queries, clarification, correction, unsafe wording, confirmation replay, stale calls, session authentication, microphone ownership and readback.
- Python: 49 tests passed; Ruff lint and format checks passed. Tests cover native tools, provider constructors/options, configuration, optional speech stages and notebook boundaries. Worker CLI import/startup help passed.
- Production build passed. The native LiveKit client is loaded on demand; its approximately 605 KB minified chunk triggers Vite's size advisory. Initial application JavaScript is approximately 294 KB minified.
- Chrome: 25 production-browser scenarios passed, covering mobile/desktop layouts, financial flows, voice-panel behavior, failed session fallback, cancellation, persistence, offline operation and PDF flow.
- Sarvam compatibility was checked against the installed pinned 1.8.12 plugin and official references. Synthetic constructor checks do not establish live account access or speech quality.
- No live STT/LLM/TTS inference, physical microphone interruption or end-to-end latency benchmark was performed. These require configured provider credentials and a running LiveKit worker. The token issuer retains the existing development-only authorization boundary; public deployment needs authenticated room issuance.
- No GitHub push was performed.

---
# Release audit

## Supplied palette and home-panel correction

- Replaced the dark green theme with the supplied pale blue reference, restrained blue actions, indigo user bubbles, sand assistant bubbles and desaturated charcoal-blue navigation. Updated native form controls, browser chrome and PWA colors.
- Installed Lucide React for navigation, settings, voice, send, disclosure and recent-update icons. The white curved area is now a blurred text-exit edge above the conversation, not an animated waveform.
- Manual collapse survives recognition, processing and reply playback; a new capture/session or typed submission opens it again. A browser regression exercises the recognition-to-reply transition and next capture.
- Production build and 25 Chrome browser scenarios passed, including all existing financial/persistence regressions. Final native-control and screenshot checks followed the last palette adjustment. Earlier unit verification remains 161 passing tests; ledger arithmetic was unchanged in this UI revision.


## Sketch implementation and date-aware queries — 29 November 2026

This section supersedes earlier screen-layout and query-scope notes below.

- Implemented the supplied Home, employer-history and statement sketches with a graphite/green theme, compact totals, white voice waveform, expandable conversation and recent updates. Home scrolls as a page; conversation has its own bounded window and follows new replies.
- Employer selection and Apply-based dates are visible above the overview and selected history. Transactions open in a full-screen detail dialog. Statements use shortcut periods, editable dates, a scrollable preview and export actions below it.
- Read questions use a shared typed metric/employer/date query. Saved ledger records compute exact amounts locally. Supported local English/Telugu/Hindi date grammar includes last N days/weeks/months, previous calendar months and explicit ISO ranges; ambiguous dates/names ask for clarification. Optional model tool proposals use the same validation and arithmetic.
- Closing balances carry prior debt; received/earned totals use the requested interval. All-employer debts do not offset unrelated advances. A read clarification invalidates a previous save confirmation.
- Final production build passed. All 161 unit tests across 11 suites passed. All 24 Chrome browser scenarios passed against the production preview, including 320/1440 layouts, voice expansion, query follow-ups, full-screen details, partial payments, offline persistence and PDF generation.
- Rendered Telugu and all-employer PDFs were checked: white print output, readable script, A4 margins and separate employer pages. Phone screen captures were inspected.
- Live paid speech/model services and physical microphone/speaker latency were not measured. The local parser remains bounded grammar; it is not unrestricted Siri-style understanding. The optional LiveKit bundle remains dynamically loaded and triggers Vite's size advisory.



## Conversation interface redesign

- Home is a bounded, 60-message conversation view with user/assistant alignment,
  automatic following, fixed totals and composer, and a reduced-motion voice indicator.
  Conversation text stays in memory across tabs; saved financial records remain durable.
- Employer overview contains names and lifetime balances. A separate detail screen
  shows newest-first transactions with running balances, corrections and reversals.
- Period presets replace default paired calendars. Custom dates remain available.
- PDF preview/export supports one or all employers, transaction detail and name choices.
  Browser Save as PDF remains the export mechanism, with A4 margins and page separation.
- Settings use plain task labels; provider names, disabled setup controls and timing
  diagnostics are removed from the settings UI. External processing still requires consent.
- Payment confirmation no longer mistakes an entry's negative balance change for an advance.
- Build/typecheck passed; 140 TypeScript tests passed. All 20 browser scenarios were
  checked against the production build in installed Chrome, including focused reruns.
  The cached headless browser intermittently timed out creating pages on this machine.
- Phone/desktop screenshots and rendered Telugu/multi-employer PDFs were inspected.
  These checks do not measure live provider latency or actual speech quality.

## Conversation orchestration branch

This section supersedes the previous MVP audit below for branch
`feat/conversation-orchestrator`.

- Production build and TypeScript: passed.
- TypeScript unit/storage/transport tests: 139 passed across 10 suites.
- Browser suite: 17 passed in local Chromium against the production build;
  the four new consent/model/LiveKit recovery checks were rerun after final UI changes.
- Native Python worker checks: 6 passed against pinned LiveKit Agents 1.8.12.
  Provider construction/capabilities, RPC output, no retry on timeout, cancellation,
  ignored turns and the turn budget are checked without paid calls.
- npm dependency installation audit: zero reported vulnerabilities.
- Visual inspection: cloud understanding/readback settings at phone width;
  checkbox size/shrink was corrected following screenshot inspection.

The local interpreter now composes amount spans and action cues jointly, handles
both clause orders, preserves uncertainty and separates date digits from money.
Employer script matching uses a generic consonant fold over notebook names;
the previous demo-surname substitution table was removed. Collisions ask for a
choice. Native language number vocabularies and grammar rules remain explicit data;
this is not an open-ended local language model or guaranteed arbitrary transliteration.

Model proposals share the existing financial dialogue controller. Strict command
validation excludes save/approve/delete tools, converts decimal money to integer
paise and rejects unknown fields, invalid dates and invented employer IDs. No key
or consent means no model request. Model failure/invalid output uses the local
interpreter with a 30-second circuit breaker. Leaving the screen or revoking
consent aborts pending interpretation before draft mutation.

The optional LiveKit worker transports streaming speech to the same interpretation
path through authenticated-in-room agent RPC. A ready handshake precedes microphone
capture. Browser deduplication rejects conflicting turn IDs, bounds retained results
and holds the microphone lease through late permission resolution. The worker
speaks only the browser's verified reply, with no second LLM conversation loop.
Token grants are room-scoped, expire after five minutes and publish microphone only.
Anonymous issuance requires explicit development mode and is disabled in production.
Worker sessions cap time/turns; native speech consumption is separate from Node's
HTTP provider limiter. See README for deployment and quota boundaries.

Not verified: real model tool accuracy, paid streaming speech, a complete physical
LiveKit call, audible native-language quality, noisy-room recognition, or physical
end-to-end latency. Browser model responses/speech and RPCs were mocked. SDK
construction tests prove interface compatibility, not provider integration success.
The native SDK is a separate lazy-loaded bundle; zero-key typing does not load it.

## Current improvement branch verification

This section supersedes the inherited release audit below. The implementation
was compared with the local employment voice app, Voice-Starter main, and the
supplied masterclass transcript. UI UX Pro Max guided focus handling, touch
controls, recovery feedback, typography and mobile content priority.

- Unit and storage regressions: 106 passing tests across eight suites.
- Production build: TypeScript, Vite and compiled Express successful.
- Browser regressions: thirteen passing in local headless Chromium against the
  production build, using real IndexedDB and Web Locks.
- Browser coverage: compound amount entry, unsafe correction, payment, reload,
  statement consistency, cross-tab refresh and duplicate prevention, isolated
  practice, Hindi persistence, consent focus/Escape/restoration, 320/360px and
  landscape layouts, 200% text, offline entry/reload, microphone denial, Telugu
  printing, and a late spoken yes after leaving Speak.
- Visual inspection: English Speak/Ledger/Statement, Hindi and Telugu Speak,
  large-text layout, and Telugu print CSS screenshots were inspected. Phone
  statements use stacked rows so earned/paid/balance remain visible together.
- Speech synthesis/recognition events in browser tests are controlled mocks.
  No real provider credentials or audio were used. No recognition accuracy or
  measured physical latency reduction is claimed.

PR review regressions additionally cover comma-separated spoken amounts, different-amount
same-day decisions, selecting a correction from multiple records, partial duplicate
drafts, ambiguous correction confirmation invalidation, consent-gated readback,
provider-switch consent, missing-script 404s, rejected HTML asset caching, and atomic
employer edits versus clearing without Web Locks. Failed asset validation leaves
the complete cached offline shell unchanged.

Financial protections now include compound-number interpretation, conservative
rejection of unsupported amount syntax, invalid-correction confirmation blocking,
two-minute confirmation expiry, valid employer/date/reference checks, safe integer
aggregate limits, atomic batch writes and serialized clearing on Web Locks browsers.
Period totals, opening and closing balances come from the same statement object
for display, readback and sharing. Draft prompts are reconstructed in the selected
language after a language change or return to Speak.

The voice pipeline has full-response deadlines (12s STT, 8s cloud TTS), no automatic
paid-call retries, shared fallback/playback ownership, bounded browser synthesis,
capture cancellation, recorder cleanup/watchdogs and consecutive speech detection.
The short endpoint is used only for short questions. It is energy-based detection,
not speaker verification or a tested noisy-environment recognition guarantee.

Diagnostics retain the latest 200 valid timing samples per stage and 200 outcome
events, including failures/cancellations. `ttsFirstAudio` is synthesis request to
first playback; `endToEnd` is transcript-processing start to first playback.
`speechEndToAudio` starts at the last detected above-threshold audio sample and
includes endpointing, STT, interpretation and playback startup. It is a device-side
estimate, not a microphone-to-ear laboratory measurement. Browser recognition
cannot supply that speech-end marker and does not create a fabricated sample.

Remaining validation: real Sarvam Telugu/Hindi/code-switching audio, soft/noisy
speech, long pauses, real Bluetooth/incoming-call behavior, physical Android/iOS
microphone and autoplay policies, printer pagination, manual screen-reader checks,
and independent worker usability sessions. These need actual devices, credentials,
consented audio and people. Fluent speakers should review translated wording.

Records remain device/browser/origin-local. The UI explains this and recommends
saving important statements. PDF export is not a restorable backup. No cloud sync,
authentication or new product screens were added. Cross-tab semantic serialization
uses Web Locks; older browsers without that API retain atomic/idempotent batches
but do not gain a new cross-tab locking implementation. Voice request budgets are
per process; enforce provider account limits and shared limits for multi-instance
hosting. Changes are local on the improvement branch and have not been pushed.

## Inherited audit (historical evidence)

The following sections predate this improvement pass. Their external competition,
repository and deployment observations were not rechecked in this session.

## Verdict

Sakshi fits the public India Runs on Voice theme. It gives a worker a reason to use voice from the first screen and turns a mixed-language wage conversation into a usable record. The strongest demo is the combined work and payment command, a spoken correction, and a statement showing the revised balance. The public event page says round-specific criteria are provided with each round. Placement depends on those criteria and the quality of the live demo. [India Runs on Voice](https://hackos.scaler.com/wispr/)

On a 390 × 844 Chrome viewport, the three-screen structure worked. Speak gives the balance and microphone the strongest visual emphasis, with typing and practice visible on the same screen. The navigation and primary Speak controls have all three language variants. Secondary labels and statement tables still use English. Physical mobile usability, screen-reader use and low-literacy user testing remain open.

## Verification results

| Check | Result |
| --- | --- |
| Locked dependency install and dependency audit | Passed. The final npm audit reported zero findings. |
| TypeScript, Vite and compiled Express build | Passed. Production output is in `dist/` and `dist-server/`. |
| Automated regression tests | 33 passed, zero failed across parser, conversation and ledger suites. |
| ₹500 Telugu work and ₹200 Hindi payment | Passed via typed multilingual input in headless Chrome. The remaining wages showed ₹300. |
| Combined work/payment, amount and employer corrections | Passed in automated tests. Corrections require another confirmation and work plus payment are separate entries. |
| Repeat confirmation and duplicate detection | Passed in automated tests. Same-day duplicate dialogue and accepting a separate payment are covered. Cross-tab serialization is implemented with Web Locks, with physical multi-tab testing still open. |
| Negation, advances and similarly named employers | Passed in automated tests. |
| Historical cutoff | Passed in automated tests. A later payment is excluded from yesterday's balance. |
| Zero-key startup and microphone denial | Passed with both dev and production startup. In headless Chrome the app displayed consent and recovered to typed input after the permission rejection. |
| Reload, offline shell and persistence | Passed in headless Chrome using the production server and disabled network. The ₹300 ledger remained accessible. |
| Practice isolation | Passed in headless Chrome. Practice showed a separate notebook and the real ₹300 balance returned when exiting. |
| Statement | Passed in unit tests and the browser preview for dates, amounts and the disclaimer. Chrome produced a PDF. Both script ranges were extracted from the PDF, and the rendered page showed Telugu and Hindi names, correct amounts and the disclaimer. |
| Sarvam API contract | Passed against a local mock for STT and TTS, including Unicode keyterms, model, speaker, and rejection of an invalid media type. |
| Live multilingual audio, physical playback stop and measured latency | Pending. A working Sarvam key, microphone and speakers were unavailable in this session. |
| WhatsApp and device installation | The app implements explicit draft handoff and a PWA manifest. A real WhatsApp send and install on a physical phone were not exercised. |

During development, the verification first caught a TypeScript return-type mismatch around Web Locks and an outdated statement test expectation. Both were corrected. The original dependency audit reported six development-tool findings. The updated lockfile audit reported zero. The final verification has no failing automated tests.

## Scaler × Wispr Flow submission check

This checks the code-on-GitHub requirements supplied for Round 2.

| Requirement | Result |
| --- | --- |
| Public GitHub repository | GitHub reports `Koushikroyal2005/Sakshi-VoiceApp` as public. Its current `main` uses a different application build and did not contain either `Dockerfile` or `docker-compose.yml` when checked. The ZIP's Docker setup builds the ZIP source tree. |
| One-command Docker setup | `docker compose up --build` is documented. The official Docker Compose CLI accepted the file with `config --quiet`. An actual container launch was blocked by the missing local Docker Engine. |
| Published port shows Sakshi | Compose maps `3000:3000`. A clean host run using the same production command and dependencies served the Sakshi HTML and JavaScript bundle on port 3000. |
| Starts without keys or `.env` | Passed on the clean local runtime. `/api/health` returned `{"sarvam":false}` and TTS reported that voice was unconfigured. The earlier Chrome test verified the zero-key workflow. |
| Example environment | The ZIP includes `.env.example` with an empty optional API key, model defaults and port guidance. |
| Roughly 300 lines written during the hackathon | The ZIP has 1,903 nonblank application lines across TypeScript, JavaScript and CSS. Eligibility depends on which changes were made during the event and can be shown against the starter or pre-event commit history. The source count alone cannot establish that. |

A live link is optional under the supplied rules. They allow a single submission by 30 November at 11:59 pm. The excerpt identifies the GitHub deliverable and refers to two other items without specifying them.

## Architecture review

| Principle | Evidence and limits |
| --- | --- |
| Single responsibility | Parsing, voice transport, wage arithmetic and storage live in distinct modules. The conversation controller still coordinates a number of clarification branches. |
| Open/closed | Speech and repository implementations can change behind their interfaces. Extending the supported wage language still requires parser rules and regressions. |
| Liskov substitution | The real and practice repositories expose the same read and atomic batch contract. Actual IndexedDB persistence was checked in Chrome. Browser speech capabilities and latency vary by adapter. |
| Interface segregation | Voice capture and playback are separate interfaces, and the ledger depends on a storage contract with a small set of operations. |
| Dependency inversion | The conversation controller receives an intent resolver and the ledger receives its repository. React wires adapters at the edge. Arithmetic stays in TypeScript. |

Atomic storage, repeat-confirmation protection, append-only corrections and privacy boundaries were more important than adding interfaces for their own sake. The app stays a modular monolith.

## Scope gaps to keep visible

- Both parts of a combined wage command currently share one effective date. Use separate commands for work and payment on different days.
- Today and yesterday are supported for spoken date handling. Statement date ranges are available on screen. The parser handles its supported phrases and can ask for rephrasing when language is ambiguous.
- Historical note: the original MVP deferred model interpretation and continuous voice. The conversation branch above adds optional model tools and local-development LiveKit sessions.
- PDF uses browser print-to-PDF. Script rendering and pagination depend on browser and installed fonts.
- The local workspace was the implementation reference. A Voice Starter repository URL was not supplied.
- A public deployment, hackathon submission and Git push were outside the requested ZIP delivery.

### Multilingual totals and voice control follow-up

The three summary cards share label/amount grid rows, so wrapped Telugu/Hindi labels keep all amounts aligned. Indigo, sand and pale-blue tints identify earned, received and outstanding totals without changing their order or relying on color alone. The top audio icon and composer microphone share one consent-aware start/stop action. Tab navigation remains at the bottom at every breakpoint. Direct browser checks verified amount alignment and bottom navigation for English, Telugu and Hindi at 320, 390 and 1440 pixels.
The three focused browser regressions passed, including the top icon opening consent/capture and manual collapse across the reply.

Responsive correction: phone/tablet widths below 900px keep bottom navigation; laptop widths restore the sidebar. The phone shell keeps navigation outside the scrolling content and limits header text beside the voice control. Narrow-phone, landscape/large-text, responsive-screen and multilingual alignment checks passed (3 browser scenarios). This supersedes the earlier all-breakpoint bottom-navigation note.

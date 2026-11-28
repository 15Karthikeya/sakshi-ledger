# Release audit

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
- The optional schema-validated LLM fallback and continuous duplex voice are deferred. Voice is intentionally tap-per-turn.
- PDF uses browser print-to-PDF. Script rendering and pagination depend on browser and installed fonts.
- The local workspace was the implementation reference. A Voice Starter repository URL was not supplied.
- A public deployment, hackathon submission and Git push were outside the requested ZIP delivery.

# Sakshi Ledger

A standalone voice wage notebook with a React frontend and one managed application
backend. The Stitch-based UI, Telugu/Hindi/Indian English, IndexedDB records,
exact-paise accounting, employer history, corrections, statements, PDF export,
practice notebook and offline shell remain part of Sakshi.

## One-time setup

Requirements: a supported Node version (see package.json), npm, and **uv** for
voice. uv installs the pinned Python 3.13 environment. On Windows, install uv with
`winget install --id astral-sh.uv --exact` if it is missing. Docker and a LiveKit
Cloud account are not required.

```powershell
cd sakshi-ledger
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Edit **only the root `.env`**. To use voice, set `LIVEKIT_ENABLED=true` and paste
`SARVAM_API_KEY` and `GROQ_API_KEY`. The examples select Sarvam `saaras:v4`, Groq
`openai/gpt-oss-20b`, and Sarvam `bulbul:v3`/`shubh`. Existing provider/model choices
are retained; other supported providers and profiles remain configurable.

```powershell
npm run setup
```

Setup reuses a compatible local LiveKit installation or installs the pinned official
release after SHA-256 verification. It prepares locked Python dependencies and VAD
assets, and records their dependency fingerprint. Repeating setup reuses prepared
assets; ordinary startup never installs or downloads dependencies. Run setup again
if Python dependency files change or local assets are removed. Missing uv produces
an actionable installation instruction, rather than changing your OS silently.

If upgrading from the earlier layout, setup migrates missing nonblank values from
`voice-runtime/.env` into root `.env`. Existing root values win. The old private file
is not deleted, but is no longer read at runtime. Private keys are never printed.

## Start the application: two commands

Terminal 1, from the repository root:

```powershell
npm run dev
```

Terminal 2, from the same directory:

```powershell
npm run backend
```

Open **http://localhost:5173**. Wait for the backend's worker-registration message,
then use voice and approve microphone access. No manual LiveKit or Python terminal
is needed. Do not keep the old manually launched worker running: close its terminal
before starting the new backend. An already-running, authenticated local media
server can be reused and is left running when Sakshi exits.

Ctrl+C in the backend terminal stops accepting sessions, drains/closes its native
worker, closes the API and stops its owned media process. It never kills a reused
media service or an unrelated process occupying a port. API defaults to 8787;
internal media uses 7880/7881/7882 and worker health uses 8788. Services bind locally.
Restart the backend after `.env` or Python changes. `npm run backend` deliberately
does not hot-reload the worker while a financial conversation is active.

Leave `LIVEKIT_ENABLED=false` for zero-key operation. The backend then starts only
the API. Typed/local parsing and IndexedDB remain usable, and browser speech has
its own consent flow. Browser-vendor speech is not guaranteed offline.

## Welcome and mobile sign-in

Open the app to choose Telugu, Hindi or English and sign in or continue as a
guest. The keyless guest notebook starts with labelled sample records. Its
changes reset on reload, and it offers statement previews for practice.

For a local OTP test, add `AUTH_PROVIDER=demo` to your private root `.env` and
restart `npm run backend`. The demo is available via the loopback development
API. Use a fictional 10-digit mobile number beginning with 6–9. Enter the
six-digit code from the backend terminal. This mode sends no SMS.

To enable SMS, select `AUTH_PROVIDER=twilio`. Set
`TWILIO_VERIFY_SERVICE_SID`, `TWILIO_API_KEY`, and `TWILIO_API_SECRET` for a
[Twilio Verify service](https://www.twilio.com/docs/verify/) configured to
send six-digit codes to your intended destinations. Set a stable private
`AUTH_ACCOUNT_SECRET` using
`node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Use HTTPS
for public deployments. The loopback development backend also accepts local HTTP
for testing. Confirm destination delivery with your provider account before
relying on live SMS.

The server keeps expiring challenges, rate limits and login sessions in process
memory. Restarting the server ends its sessions. A multi-instance deployment
needs shared challenge, rate-limit and session storage.

Account sign-in selects a browser-local notebook. Records are not synced to
other devices. The old device notebook remains available from the welcome page
in the browser that created it. The browser profile is the storage security
boundary. A previously opened signed-in notebook can be used offline until
session expiry. After an offline reload, reconnect to restore the sign-in.

## Architecture

```text
Sakshi React frontend
    -> Sakshi application API
        -> backend supervisor
            -> internal local LiveKit media transport
            -> internal Python Voice-Starter engine
                -> selected STT / LLM / TTS providers
                -> authenticated device notebook tools
                    -> existing conversation executor / IndexedDB ledger
```

There is one inference/session engine: Voice-Starter's native AgentSession,
provider registry/catalogs/factories/profiles, streaming, VAD, interruptions,
cancellation, fallback guards and typed tool executor. The supervisor manages
processes only. Browser WebRTC audio connects directly to the backend-managed
local transport; Express is the control API, not an audio/inference proxy.

Express is retained for existing token issuance, request validation, consent
headers, usage controls and optional static serving. Python remains responsible
for native speech/model sessions. Reimplementing either working runtime to remove
a language boundary would introduce unnecessary migration risk. All files are
inside this repository; no sibling Voice-Starter checkout is needed.

The browser keeps authoritative records, arithmetic and financial confirmation.
Native tools can query and propose drafts; no model save/approve tool is added.
This phase does not redesign conversation intelligence or financial behavior.
See [architecture/lifecycle details](docs/ARCHITECTURE.md),
[upstream provenance](voice-runtime/UPSTREAM.md), and
[Sarvam SDK compatibility](docs/SARVAM_COMPATIBILITY.md).

## Availability and recovery

`GET /api/health` returns actual internal-service status and ownership, text/speech
readiness, fixed failure reasons and credential-presence flags. It never returns
keys, employer records, transcripts or private provider responses. Successful
registration/configuration is **not** a successful paid inference test.

The API stays available in degraded voice mode if setup, configuration, credentials
or worker startup fails. Token issuance returns 503 until the requested voice
stages are ready. If a service later stops, monitoring withdraws readiness. Native
SDK reconnection remains in charge of temporary media interruptions; the supervisor
does not create a second inference pipeline or blindly restart conversations.

Common reasons include `setup_required`, `invalid_voice_configuration`,
`worker_health_port_occupied`, `media_port_occupied_or_credentials_mismatch`, and
`worker_registration_failed`. Check root `.env`, run setup when indicated, and
restart the backend. Occupied ports are reported, never freed by killing strangers.

Provider fallback is explicit and compatibility-checked; language/voice/model
availability still depends on the provider account. The pinned Sarvam normal and
realtime adapters have distinct supported model/options. See the compatibility doc.

## Local security and existing behavior

- Root `.env`, local executables, runtime config, setup markers and process locks
  are ignored by Git. Provider credentials remain backend-side.
- The anonymous token issuer is local-development only; production/public voice
  requires authenticated room authorization and is not enabled by this launcher.
- Same-origin checks, microphone consent, short-lived room grants, request limits,
  bounded tools and financial confirmations remain in place.
- Existing provider retry/timeout and voice performance settings are unchanged.
- Records stay in browser IndexedDB at their original origin. Use the same browser
  and http://localhost:5173 to see existing records. Offline UI availability still
  depends on the installed service-worker shell.
- PDF uses the existing browser print/save flow. Reversal is append-only; the
  redesign does not silently delete financial records.

## Docker Desktop: complete local application

For a no-key prototype check, start with `docker compose up --build` from a
fresh clone. Open **http://localhost:3000**, enter as a guest, and type
“I earned 500 from Sharma.” Follow the employer prompt if needed, review the
entry, then save. Ask “How much is pending from Sharma?” and open Statement.
Clear chat removes the displayed conversation; the saved entry stays in the
notebook. Guest changes are for practice.

When live voice is configured and the language model returns a rate limit,
Sakshi can keep the microphone and speech service connected while the local
parser handles a supported request. Use a clear “yes” after the review.
Existing or uncertain cloud writes are checked before fallback. If speech
services are unavailable, use browser voice where available or type.

Docker is optional. The image contains the built frontend/API, locked Python 3.13
voice runtime, VAD assets and pinned LiveKit 1.13.11 binary. The existing backend
supervisor starts them, reports readiness and drains them on shutdown. No sibling
Voice-Starter checkout, LiveKit Cloud account or separate installer is needed.
The first image build downloads dependencies; ordinary restarts reuse the image.

Start Docker Desktop in Linux-container mode. Stop the native `npm run backend`
first: Docker needs its media ports 7880–7882. In root `.env`, set
`LIVEKIT_ENABLED=true` and your existing STT/LLM/TTS provider keys and selections.
Compose reads this file at runtime; it is excluded from the image build context.
Provider keys stay server-side. With no `.env` or keys, the local notebook still
starts and health reports advanced assistance unavailable.

For automatic host IPv4 detection, run the launcher from the project directory:

```powershell
# Windows (PowerShell or Command Prompt)
.\start-docker.cmd -d
```

```sh
# Linux/macOS
sh ./start-docker.sh -d
```

Both launchers run `docker compose up --build`, forwarding additional arguments
such as `-d`. They preserve an explicit `LIVEKIT_HOST_IP` from the terminal or
root `.env` (terminal takes precedence). Otherwise they detect the active IPv4
route without sending network traffic and pass its address to Compose. If
detection is unavailable, they print a message and use `127.0.0.1`. No additional
packages are required; Windows uses built-in PowerShell, Linux uses `ip` when
available, and macOS uses `route`/`ipconfig`. Launchers do not modify `.env`.

The standard hackathon startup remains supported without `.env` or secret keys:

```sh
docker compose up --build
```

This direct command uses loopback media unless `LIVEKIT_HOST_IP` is configured;
use a launcher for automatic detection. Read logs with
`docker compose logs -f sakshi`. Ordinary restarts can use `docker compose up -d`
with the same explicit `LIVEKIT_HOST_IP` to reuse the image.

Open **http://localhost:3000** and grant microphone permission. Compose 2.24 or newer
is required for the optional env file. App port 3000 and signalling port 7880 bind
only to host loopback. Media ports 7881 TCP and 7882 UDP bind to `LIVEKIT_HOST_IP`
(default `127.0.0.1`), and LiveKit advertises that same address with internal IP
advertisement enabled. UDP is enabled with TCP fallback; `LIVEKIT_FORCE_TCP=true`
is an optional TCP-only override. Worker health remains private.

To override detection, set `LIVEKIT_HOST_IP` to your computer's active LAN IPv4
address in root `.env` or the terminal environment. For example, in PowerShell:

```powershell
$env:LIVEKIT_HOST_IP = "<your-host-IPv4-address>"
docker compose up -d --force-recreate
```

Use a concrete address assigned to your host, not `0.0.0.0` or the container IP.
Automatic detection runs each time a launcher starts; update explicit addresses
after network/DHCP changes. On VPNs or hosts with multiple interfaces, explicitly
select the host address if the preferred route is unsuitable. Allow media ports through your local firewall
if needed. App/signalling still use localhost, so this remains a Docker-host setup,
not phone/LAN app access or public hosting. Microphone capture requires a browser
secure context; localhost is supported. Native `npm run backend` retains loopback
advertisement and ignores `LIVEKIT_HOST_IP`.

The permanent configuration replaces `.local/docker-test/livekit.mjs` and
`.local/docker-test/compose.yml`; use the root Compose file without the temporary
override or bind mount. No `.env` or secret provider keys are required to start
the notebook. Voice requires `LIVEKIT_ENABLED=true` and valid provider credentials;
missing credentials leave the notebook running with assistance unavailable. The
bundled LiveKit development credentials are local defaults, not provider keys.

After editing keys, recreate with `docker compose up -d --force-recreate`.
Stop with `docker compose down`. IndexedDB records remain in your browser and are
separate from records at port 5173 because each origin has its own storage. Do not
clear browser data to switch between them. `docker compose ps` checks application
availability; `/api/health` additionally reports engine/provider configuration.
Neither proves a successful provider inference. Provider quotas still apply.

The Docker image build and container startup have now passed. `/api/health` reports
managed media/worker ready and all three providers configured. This checks startup,
not live model inference or browser audio networking. `npm run dev` / `npm run backend`
remain unchanged for native local development; `npm run build` / `npm start`
still support the standalone static/offline path.

## Verification status

The backend restructure was initially reviewed in source without execution.
The subsequent authorized Speak reliability phase at `9e0535e` passed the production build,
124 focused TypeScript regressions and 16 Python regressions. These use local
state and mocked transports; no browser automation or live provider calls were run.
Live multilingual quality, mobile interactions and interruption latency remain
separate verification work. The build reports a large lazy-loaded voice chunk.
The final action/presentation refinement after that commit has not been built or
tested, per instruction. Its regression code is updated for later verification.

## Unified conversations

The default native pipeline is Sarvam STT -> Groq GPT-OSS-20B -> Sarvam TTS,
selected with `VOICE_PROFILE=sakshi_sarvam_groq`. Supply `SARVAM_API_KEY` and
`GROQ_API_KEY` in root `.env`, enable `LIVEKIT_ENABLED=true`, then run
`npm run setup` once if dependencies are missing. Start `npm run backend` and
`npm run dev` in separate terminals from the repository root. Keyless guest and
offline notebook operation remain available without `.env`.

NVIDIA remains available through `VOICE_PROFILE=sakshi_sarvam_nvidia` and its
existing catalog. Automatic LLM fallback is off by default: leave
`LLM_FALLBACK_PROVIDER` empty. Opt-in native fallback retains its existing partial
output guard and may perform native provider recovery probes.

LLM retries are zero independently of speech. `LLM_TIMEOUT_SECONDS=8` controls
LLM attempts; `PROVIDER_TIMEOUT_SECONDS` and `PROVIDER_MAX_RETRIES` still control
speech. `LLM_COMPLETION_TOKENS=768` caps completion including reasoning;
GPT-OSS uses low reasoning. `LLM_CONTEXT_TOKENS=4000` includes instructions,
tool schemas, working history and the completion reserve. Context is compacted
again on **every** native LLM request, including tool continuations. Local `tiktoken` uses GPT-OSS's `o200k_harmony` BPE for serialized
messages and schemas, with 256 tokens reserved for provider chat/tool framing.
Provider stream usage replaces reservations with actual input/output totals.
For Groq, confirmed cached input is excluded from the local TPM charge; reasoning
is already included in completion. Cache hits are never assumed at admission.
See [Groq cached-token accounting](https://console.groq.com/docs/prompt-caching).
Remaining-token headers are compared against only reservations not already covered
by their snapshot, avoiding double subtraction. Provider headers are authoritative;
we do not invent cached-token refunds to a header that might already reflect them.
Other configured models use this tokenizer as an estimate; provider usage is
authoritative. Tokenizer data is downloaded with existing setup assets, never
during a voice turn. Oversized
current turns fail visibly without truncating user input or authorization evidence.
Full available device history and drafts are independent of the working copy;
`notebook_context(history_offset=...)` retrieves bounded older history pages.

`LLM_TOKENS_PER_MINUTE=8000` bounds a rolling reservation ledger shared across local workers.
Every continuation reserves tokens. Unknown usage after cancellation/failure keeps
the reservation for 60 seconds. Provider remaining/reset headers and Retry-After
are respected; 429 does not trigger an immediate retry or background inference.
Temporary failures keep the transport alive. For provider 429 or local capacity
limits, the notebook first checks whether the admitted transcript can safely
continue with the local parser and existing speech session. That ends cloud
recovery for the turn. Otherwise the original request is retained and a single
foreground timer respects the cooldown or reservation expiry, with at most two
automatic continuations per request.
A concise Telugu/Hindi/English notice is spoken without another inference call;
repeat announcements are suppressed, with one final notice after exhaustion.
Oversized context asks for a narrower request; permanent/configuration errors do
not enter the quota retry path. Retry/Continue remains an optional fallback.
New input, explicit stop, hidden/inactive screens and notebook/account changes
cancel or suspend scheduled work. Reconnection restores context/output without
automatically publishing the microphone. Recovery reconciles accepted writes,
returns actual saved receipts, invalidates old authorization, and refuses to
recreate known operation IDs. No financial tool call is automatically replayed. A local SQLite ledger retains only token counts, timestamps and quota headers
under a hashed provider identity, preserving cooldown/reservations across native
reconnections and worker restarts. Separate hosts do not share this ledger;
provider headers/429 remain authoritative for account-wide limits.
An 8K TPM account cannot support unlimited turns or concurrent sessions.

Structural diagnostics record per-turn call counts, preparation time, reserved
and actual tokens, native TTFT/generation/STT/TTS/endpointing metrics, and disconnect
reasons. No provider benchmarking was performed; test real speech latency manually.

Consented online typing and speech use one native AgentSession and LLM tool loop.
Typing bypasses STT. Muting the microphone keeps the conversation connected; a
text-only connection upgrades through a new native room when microphone publishing
or previously uninitialized speech output is explicitly requested. Enabling output
does not enable capture. Device-owned drafts and bounded recent history
survive that transition. The panel respects manual collapse across navigation and
only follows new messages while you are near the bottom.

Native input and response IDs track request admission separately from completion.
An interrupted request remains available through **Continue request**, even after
the composer cleared. Continuation reconciles stable ledger operation IDs first.
Leaving Speak mutes capture; returning does not automatically restart it.

Financial tools prepare/revise one stable draft and offer one final review.
A review becomes actionable only after its financial facts have been presented
visually or its controlled native readout has actually played with audio enabled.
Response generation alone cannot establish presentation. Queries, corrections and expiration
invalidate the authoritative Save state.
A later user response is interpreted by the LLM; the device checks the exact review,
draft revision, real input turn, single-use authorization and unchanged ledger before
saving. The on-screen Save button is an explicit alternative. Read-only queries need
no approval. Offline compatibility is labelled and explicitly selectable; a failed
online send is never silently parsed locally. Unsent text remains available for retry.

See [conversation boundaries and verification limits](docs/CONVERSATION.md).

Local Docker Desktop voice offers UDP media on port 7882 with TCP fallback on
7881. Set `LIVEKIT_HOST_IP` to your host's active IPv4 address when Docker Desktop
needs a routable host candidate. `LIVEKIT_FORCE_TCP=true` restricts media to TCP.
These settings affect transport only, not model selection. The permanent networking
integration was implemented without rebuilding Docker or running runtime tests;
the successful voice result reported by the user used the temporary override.
The portable launchers were added without rebuilding Docker or executing startup
or extensive tests.


## Conversational reliability follow-up (implementation, not end-to-end verification)

The native controlled-review path also speaks verified terminal receipts directly
when `finalResponse=true` and the result fully answers the request. Saves,
cancellations and complete balance/statement answers skip a redundant model
continuation. The flag changes delivery only: it cannot authorize, calculate or
claim a financial result. Additional intentions/reasoning still use the native
LLM loop. Schemas retain stable ordering and omit redundant titles/legacy hints;
model-facing snapshots omit request receipts, employer metadata and duplicate
active-task details. Explicit history pages contain only needed record fields.
Full available notebook memory remains separate from this working projection.

`deferReview` preserves independent intentions before presenting one final review
at a time. Origin-turn IDs distinguish related pending work from unrelated tasks.
`earnedDate` and `receivedDate` allow different work/payment dates in one atomic
write and review; both dates appear in the existing review card. `dailyRate` and
`workDays` are multiplied by deterministic integer-paise logic. Duplicate checks
match amounts, effective dates, type and relevant work facts, rather than treating
all same-day entries as duplicates. Exact repeats still require clarification.
Employer changes to committed records still need safe reversal/replacement.

Native TTS failure retains valid text and permits one audio-only retry for the
same current turn, without regenerating an answer or financial operation. A review
is never considered audibly presented when audio failed. Empty recognized turns
ask for repetition; inputs up to 4,000 characters retain their full authorization
evidence. Larger speech requests receive a localized request to split the input.
The existing panel-collapse preference and anchored scroll behavior are retained.
Obsolete typed/voice responses cannot navigate or overwrite a newer request.

No tests, builds, lint runs, browser automation, benchmarks or paid provider calls
were executed for this follow-up. Regression code was added/updated for later use.
The previous 14-test result belongs to the earlier implementation, not this change.

Manual verification must cover multilingual clarification and mixed-script speech;
seven-turn references; several intentions and interrupted reviews; split dates,
daily-rate totals and legitimate repeat payments; confirmed cached usage and quota
headers; cooldown recovery with new input/account switching; connection loss before
and after admission/commit; TTS loss with text preserved; and panel/scroll behavior.

Limits remain: two automatic recovery attempts, bounded tool steps/tasks/history,
no persistent unrestricted transcripts, and no shared quota ledger across separate
hosts. Provider chat-template framing and other providers' tokenizers remain
estimates; stale provider headers may conservatively delay admission. A request
that never reached notebook admission may need spoken repetition. Recovering an
already known financial intention cannot silently create previously unprepared
intentions; those require clarification. Browser autoplay restrictions and permanent
speech-provider failures may leave a valid response visible without audio.

The final integration round merges main's PR history while retaining Docker media
networking and automatic IPv4 launchers. New employer plus financial entry now use
one atomic storage transaction in online and limited offline flows. Prepared review
states, native response checkpoints, local barge-in and cooldown handoff were
updated. See [integration details and the remaining typed transport boundary](docs/CONVERSATION.md#final-integration-round).
Typed online input still requires the shared LiveKit session; it has not been
replaced with a separate model executor. This round ran compilation/syntax checks,
not Docker builds, provider calls or end-to-end tests.

## Optional all-Sarvam voice profile

Groq remains the repository default. To use Sarvam STT → Sarvam Conversations LLM
→ Sarvam TTS, set these values in your private root `.env`:

```dotenv
VOICE_PROFILE=sakshi_sarvam_sarvam
SARVAM_API_KEY=your-existing-private-key
SARVAM_LLM_TOKENS_PER_MINUTE=120000
```

The key is shared by all three Sarvam stages. The new profile keeps `saaras:v4`,
`bulbul:v3`, `shubh`, Telugu and VAD settings identical to `sakshi_sarvam_groq`.
Only the LLM changes to `sarvam-105b-conversations`. Switch back by setting
`VOICE_PROFILE=sakshi_sarvam_groq`. Remove any explicit `LLM_PROVIDER`, `LLM_MODEL`
or `LLM_BASE_URL` overrides before switching profiles. No automatic cross-provider
fallback is enabled. Voice still requires `LIVEKIT_ENABLED=true`; keyless notebook
startup remains available.

To select the alternative `sarvam-105b` with the existing override mechanism, use
the Sarvam profile plus `VOICE_PROFILE_ALLOW_OVERRIDES=true` and
`LLM_MODEL=sarvam-105b`. Remove that model override and restore
`VOICE_PROFILE_ALLOW_OVERRIDES=false` to return to Conversations.

The installed/pinned LiveKit Sarvam plugin `1.8.12` supports both models. This
integration uses its native streaming, tool-call/tool-result parsing, cancellation
and usage metrics against `https://api.sarvam.ai/v1/chat/completions`, documented
for both models. It sends `max_tokens` from `LLM_COMPLETION_TOKENS`, without Groq
reasoning/chat-template parameters. A Sarvam-only SDK request filter removes
unsupported `stream_options`, `max_completion_tokens` and `service_tier` injected
by the shared stream path. No package upgrade is required.

`SARVAM_LLM_TOKENS_PER_MINUTE` is a configurable **local protective budget**, not a
guaranteed Sarvam API quota. `LLM_TOKENS_PER_MINUTE=8000` retains its existing Groq
behavior and does not limit the selected Sarvam LLM. Context/completion bounds,
provider cooldown headers, bounded recovery, timeout/error handling and financial
tools remain shared. Sarvam token estimates use the existing tokenizer and are
approximate; actual usage is reconciled when returned by the provider. Missing
usage remains conservatively reserved. API access, credits and real speech/tool
quality require your runtime verification. Conversations has a documented 32K
context window; the default application context remains bounded to 4K.

After stopping a previous backend/container that occupies the local ports, start
the updated native application in two PowerShell terminals from the project root:

```powershell
npm.cmd run backend
```

```powershell
npm.cmd run dev
```

Open the Vite URL printed in the second terminal (normally http://localhost:5173).
The backend startup prints the selected LLM provider, catalog model and local token
budget without credentials. Existing Docker images require a future rebuild to
include this source change; recreating an old image only changes its environment.
Docker configuration and networking are unchanged, and no Docker build or live
provider inference was run for this integration.

References: [LiveKit Sarvam plugin](https://docs.livekit.io/agents/models/llm/sarvam/),
[Sarvam model capabilities](https://docs.sarvam.ai/api/token-factory/models/sarvam-105b),
[Sarvam V1 API](https://docs.sarvam.ai/api-reference/chat/chat-completions-v1).

The final conversational update preserves extracted clarification facts in one
unfinished draft. Generic `amount` is stored as `unclassifiedPaise` and cannot be
reviewed/saved until the model supplies `earned` or `received`. Clarification tool
requests can carry the known employer, amount, date and description; answers merge
into the existing identity/revision rather than restarting extraction. Work
description remains optional and unspecified dates use the notebook's local date.
Verified save receipts now include the current employer balance and localized
readback from deterministic ledger data. Terminal delivery still requires explicit
`finalResponse=true` and no unfinished intentions; financial authorization is unchanged.

`SARVAM_LLM_CONTEXT_TOKENS=12000` independently controls Sarvam's working context,
including instructions, schemas, history and completion reserve (maximum 32000).
Groq's `LLM_CONTEXT_TOKENS=4000` and existing token-rate settings are unchanged.
Active facts remain in the fresh structured notebook snapshot during history
trimming; raw history and model interpretation remain bounded, not unlimited.
This update passed TypeScript compilation, Python syntax checks and two focused
local regression cases. No extensive suites, browser tests, live inference or
Docker builds were run. Use the native startup commands above for updated source;
an existing Docker image needs a later manual rebuild to include this update.

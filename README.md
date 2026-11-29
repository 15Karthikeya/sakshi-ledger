# Sakshi Ledger

Sakshi is a wage notebook with **Speak**, **Ledger**, **Statement** and simple settings.
Its existing device IndexedDB, exact-paise accounting, partial payments, append-only
corrections, employer history, PDFs, practice notebook and offline shell remain in place.

## Start the local application

```powershell
npm ci
npm run dev
```

Open http://localhost:5173. No keys are required for typed commands and the local
parser. Supported browser speech remains available with separate consent; browser
speech may use the browser vendor's servers and is not guaranteed offline.
For a zero-key production build: `npm run build`, then `npm start` (port 8787).
`docker compose up --build` starts the web app on port 3000. Install Docker Engine
and Compose first. Saved wage records remain at the browser origin where entered.

## One cloud voice architecture

Sakshi's voice flow is powered by code copied from **Voice-Starter main**:

1. The browser joins a short-lived, server-dispatched LiveKit room.
2. One native `AgentSession` owns configurable STT, LLM, TTS, turns, context and interruptions.
3. Voice-Starter's provider catalogs/factories and typed tool executor select and run the pipeline.
4. The agent calls only `notebook_context` and `notebook_command`.
5. The browser notebook validates proposals and computes answers from actual saved records.
6. Financial proposals remain drafts. Actual user confirmations or existing UI controls
   enter the same financial executor; there is no model approve/save tool.

Text entered in a connected conversation uses that same session. Enabling **Help
understand my words** starts a text-only session on demand, without microphone capture.
**Read replies aloud** controls audio for text-only sessions and statement readback.
The native voice-session consent covers the ongoing microphone conversation.
No provider key is exposed in the frontend. No transaction database is copied to Python.
Notebook context exposes bounded employer names/IDs, local date and pending state;
query tools return only the requested results. Native model history remains ephemeral.

The old transcript-forwarding worker, Node model proxy, HTTP audio recorder and
REST STT/TTS endpoints have been removed. Browser-native speech is only the local
compatibility path; it never runs concurrently with the cloud session.
See [integration boundaries](docs/VOICE_INTEGRATION.md) and
[code provenance/license](voice-runtime/UPSTREAM.md).

## Configure the native voice runtime

The ready-to-edit examples select **Sarvam STT + Groq LLM + Sarvam TTS**.
There are two private environment files:

| File | What to configure |
| --- | --- |
| Root `.env` | Set `LIVEKIT_ENABLED=true`; matching LiveKit URL/key/secret |
| `voice-runtime/.env` | Paste `SARVAM_API_KEY` and `GROQ_API_KEY`; matching LiveKit URL/key/secret |

Copy examples only if private files do not already exist:

```powershell
# From the sakshi-ledger root
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path voice-runtime/.env)) { Copy-Item voice-runtime/.env.example voice-runtime/.env }
```

Both examples include `ws://localhost:7880`, `devkey` and `secret`, the public
**local development** values used by `livekit-server --dev`. These are not your
Sarvam/Groq keys and must not be used on a publicly exposed server. No LiveKit
Cloud account is required for local testing. Keep `AGENT_NAME=sakshi-voice` in the
worker because Sakshi explicitly dispatches that name. The root token issuer is
development-only; public deployment requires authenticated room authorization.

One-time setup (Windows, from the repository root):

```powershell
npm ci
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-local-livekit.ps1
cd voice-runtime
uv sync --locked --group dev
uv run python -m app.main download-files
uv run python -m app.cli providers doctor --offline
cd ..
```

The installer is reused from Voice-Starter and checks the official release SHA-256.
An offline doctor pass validates configuration, not provider account access or audio.
Then keep **three PowerShell terminals** open:

```powershell
# Terminal 1 - repository root
.\.local\livekit\livekit-server.exe --dev --config livekit.local.yaml
```

```powershell
# Terminal 2 - repository root
cd voice-runtime
uv run python -m app.main dev
```

```powershell
# Terminal 3 - repository root
npm run dev
```

Open http://localhost:5173, click voice and allow microphone access. Allow is
remembered on this browser; ending the conversation stops microphone capture.
Restart the relevant process after changing its `.env`. The worker CLI currently
does not hot-reload Python changes. Do not run a second LiveKit server on the same
ports. A connection error is not proof that a provider key is invalid.

Python 3.13 and uv are required for the worker. No Voice-Starter repository or its
commit history is needed to run Sakshi. The copied subset is self-contained.
For text-only model assistance with read-aloud off, only the selected LLM key is
required; unused STT/TTS clients are not constructed. Microphone sessions and cloud
readback require their corresponding speech credentials.

Provider selection can use `STT_PROVIDER`, `LLM_PROVIDER`, `TTS_PROVIDER`, models,
languages and voices, or reviewed YAML profiles. Restart the worker/new session
after a change. The application remains Sakshi; starter demo UI, examples,
PostgreSQL/Redis and MCP services are not part of this integration.
The optional local LiveKit installer is included only for Windows development.

The default Sarvam path uses `saaras:v4`/`codemix` and native streaming `bulbul:v3`
with `shubh`. The pinned 1.8.12 plugin supports both constructors and Telugu,
Hindi and Indian English. `sarvam_realtime` is an explicitly selected, separately
subscribed provider; that installed constructor pins `saaras:v3-realtime` and does
not accept a `model` argument. V4 Flash TTS requires compatible per-language voice
names. Do not reuse v3 speaker names with v4 Flash. Model/voice support is validated
before inference. See [Sarvam compatibility evidence](docs/SARVAM_COMPATIBILITY.md).
Provider fallback requires explicit compatible configuration, never silent vendor changes.

## Financial and conversation behavior

- Money uses safe integer paise; no model or floating-point ledger arithmetic.
- Corrections invalidate earlier confirmation. Duplicate transactions require a decision.
- Same operation/call IDs cannot repeat a side effect or change their argument meaning.
- Queries support earned, received and closing balance, named/all employers and date ranges.
  Last N days includes today; N months ago means that past calendar month.
  Closing balances carry earlier debt; advances do not cancel another employer's debt.
- Native history handles open-ended follow-ups; tools fetch current notebook facts.
  Offline language understanding remains a bounded English/Telugu/Hindi grammar.
- New speech interrupts native audio/tool reads. Disconnect invalidates stale callbacks;
  an uncertain save must be checked on screen, never assumed rolled back.
- Combined work/payment entries share a date. Use separate entries for different dates.
- Statements use preview + browser print-to-PDF; WhatsApp remains an explicit draft handoff.
- The existing frontend, supplied palette, responsive navigation and manual voice-panel
  disclosure are preserved; this branch changes architecture, not product features.

## Checks

```powershell
npm test
npm run build
npm run test:browser
cd voice-runtime
uv run pytest -q
uv run ruff check app tests
```

Browser checks require Playwright's Chromium (`npx playwright install chromium`)
or an installed Chrome channel. They exercise the production app with synthetic
voice failures. Unit tests exercise the native tool boundary, privacy/identity,
replay, corrections, confirmations and actual provider constructors without inference.
Live speech quality, hosted tool selection and physical interruption latency require
working credentials, a running LiveKit server and microphone/speakers. Mocked tests
are not evidence of live multilingual accuracy. Verification is recorded separately.

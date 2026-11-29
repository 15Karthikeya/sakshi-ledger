# Sakshi

Sakshi is a voice-first wage diary for workers who want to track what each employer owes them. The three screens are **Speak**, **Ledger**, and **Statement**. Wage records are stored in the browser's IndexedDB.

## Run with Docker Compose

Run this from the repository root with Docker Engine and Compose v2 installed.

```sh
docker compose up --build
```

Open [Sakshi on port 3000](http://localhost:3000). The Speak screen, typed commands, practice mode, ledger and statements work without `.env` or API keys. The image builds the frontend and Express server from source using the npm lockfile. Express serves both the app and the API on port 3000.

For optional Sarvam voice, copy `.env.example` to `.env`, set `SARVAM_API_KEY` and run `docker compose up -d` to pick up the change. Compose passes the key to the server at runtime. Stop the stack with `docker compose down`. Wage records stay in the browser's IndexedDB at that origin.

## Run locally

Use Node.js 20.19+ within the 20.x line, or Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open http://localhost:5173. With no API key, type commands, try the isolated practice notebook, or use browser speech if your device provides it. The development API runs on port 8787.

For Sarvam voice, copy `.env.example` to `.env`, set `SARVAM_API_KEY`, and restart. The server loads `.env` at startup. The key stays on the server. Follow the microphone prompt and use the voice button to begin each turn.

## Build and serve

```sh
npm test
npm run build
npm start
```

Open http://localhost:8787. Build output lives in `dist/` and `dist-server/`. A deployment needs those folders, `package.json`, the lockfile, and dependencies installed with `npm ci --omit=dev`. Run `npm start` from that directory and serve it through HTTPS for microphone and PWA features away from localhost. Set the host's `PORT` and optional Sarvam environment variables. The production service worker caches the shell after an online visit.

## Conversation and ledger flow

1. **Speak or type.** Tap the microphone or submit a typed command. Sarvam receives a short clip through Express when live voice is configured. Browser speech is available on supported devices in zero-key mode.
2. **Review.** The local interpreter composes money, action, employer and date entities. If configured and opted in, a model proposes typed tools through the same controller. Sakshi asks short questions when it needs more information. A combined command previews earnings and payments separately, with the net change.
3. **Confirm.** Say a confirmation or use **Yes, save** after reviewing the draft. Changes return the conversation to review. Any active entry for the same employer, date and kind triggers an explicit add/correct/same question, even if its amount differs. Bare yes cannot choose. Corrections select one existing record and read back old and new amounts before a fresh confirmation. Skipping one duplicate part keeps the other part for review.
4. **Save.** A single IndexedDB write adds the confirmed rows. Command IDs make retries idempotent. Browsers with Web Locks also serialize duplicate checks across tabs. Corrections add a reversal and replacement, preserving the original.
5. **Review and share.** Ledger shows each employer's history and balance. Statement shows entries, opening and closing balances, period totals and the worker-maintained-record notice. WhatsApp opens a draft for the selected employer. The PDF action opens the browser print dialog.

## Code map

| Code | Responsibility |
| --- | --- |
| `src/nlu`, `src/conversation`, `src/i18n` | Compositional local interpretation, optional model tool proposals, shared dialogue policy and localized replies |
| `src/domain`, `src/storage` | Integer-paise ledger, append-only history, statement calculation and persistence |
| `src/voice`, `server` | Speech provider adapters, request bounds, timing and the credentialed Sarvam proxy |
| `src/ui`, `public` | Three screens, isolated practice and the offline app shell |

The domain owns all arithmetic and can run without React, a network connection or a speech provider. Practice uses an independent, in-memory ledger that resets when you exit it.

## Voice contract

The server uses Saaras `saaras:v4` in `codemix` mode, with employer names and aliases serialized as a JSON array in the multipart `keyterms` field. Bulbul `bulbul:v4-flash` uses `language_code` and documented conversational voices for Telugu, Hindi, and English. Audio clips are sent to the configured speech provider and the app does not retain them. [Saaras REST](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/rest-api) · [Keyterms](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/how-to/keyterms) · [Bulbul REST](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/rest-api) · [Voice catalog](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices)

## Boundaries and verification

- Live Sarvam audio and device latency require a valid key, microphone and speaker. The **Voice timings** panel reports samples collected on the device.
- Browser speech availability and offline synthesis depend on device voices and the browser. The typed workflow and cached ledger are independent of speech services.
- Local dates cover today, yesterday, ISO dates and digit-based ?N days ago.? Ambiguous/future dates require clarification. For work and payment on different dates, enter two commands. Use the screen's date controls for statement ranges and ledger filtering.
- The parser covers the demo phrases, common regional number words and Indian currency formatting. Open-ended language, compound number variants and some code-mixed clauses may need rephrasing or typing. Navigation, core Speak controls and spoken replies follow the selected language. Controls, recovery messages, statement headings and shared statement text follow the selected language. Fluent-speaker review remains important.
- PDF is browser print-to-PDF. The system fonts and printer settings affect the result. WhatsApp handoff needs connectivity and an explicit send.
- OTP, authentication, cloud sync, automated backups, reminders, salary automation, public LiveKit token authentication are deferred. Optional model interpretation and local-development LiveKit streaming are implemented below.

## Verification and deployment controls

Run `npm test` and `npm run build`. For production browser regressions:

```sh
npx playwright install chromium
npm run test:browser
```

Browser tests start the compiled app on port 8790 with cloud voice disabled.
They exercise real IndexedDB, cross-tab Web Locks, language switching, keyboard
focus, responsive layout, denied recognition, offline reload and statement print
CSS. Speech events are mocked; they do not measure real speech accuracy or sound.
Test screenshots and a Telugu print PDF are written under ignored `test-results/`.

STT has a 12-second total client deadline and TTS has an 8-second deadline,
including response bodies. Neither automatically retries paid provider calls. STT provider switching requires fresh consent; TTS fallback stays inside the readback opt-in. Playback has a watchdog, and a partly spoken reply is never
replayed through another provider. Endpointing is conservative energy detection,
not speaker verification. Only confirmation/add-employer questions use the short
endpoint; amount/name/date answers allow longer pauses. Old confirmations expire
and must be reviewed again after two minutes.

`VOICE_IP_PER_MINUTE`, `VOICE_GLOBAL_PER_MINUTE`, `VOICE_DAILY_REQUESTS` and
`VOICE_CONCURRENCY` bound paid speech attempts. Daily counters reset at UTC
midnight, are per process, and reset on restart. Set provider-side spending limits
as well; multiple replicas need a shared external limiter. `TRUST_PROXY` must list
only actual proxy IPs/subnets controlled by your deployment; leave it empty for
direct serving. Docker Compose passes all these settings through.

Production builds embed a content-derived version in `sw.js`. New workers wait
for existing tabs to close; the last complete shell remains available offline.
Records remain local to the browser and origin. PDFs are human-readable copies,
not restorable notebook backups. Switching domains does not move records.

See [VERIFICATION.md](VERIFICATION.md) for current evidence and device checks.


Voice privacy: spoken readback is off by default across Speak, Ledger and Statement.
Enable **Read replies aloud** under **Settings** to permit replies
(including employer names and amounts) to be sent to Sarvam or the browser voice
service. Turning it off interrupts playback and blocks subsequent speech requests.
Microphone consent is specific to the selected provider. If capture fails, switching
to browser recognition requires a separate consent dialog; typing stays available.


## Optional model understanding

Set `LLM_API_KEY`, `LLM_MODEL` and (when needed) `LLM_BASE_URL` on the server.
The default endpoint is Gemini's OpenAI-compatible API. Use a currently supported
fast model with function calling; model names are deliberately configuration, not
embedded in the application. Other compatible endpoints can be selected by URL.
No OpenAI account or OpenAI SDK is required for this adapter.

Restart, then enable **Settings > Help understand my words**. This is
separate from speech consent. Only the utterance, selected language, employer
metadata and current draft are disclosed; full transaction history stays local.
No key, no model, no consent or no network leaves local interpretation available.

The model selects one of five proposals: prepare entry, revise entry, query
balance, generate statement or request clarification. There is no model-accessible
save/approve/delete tool. The shared controller resolves missing fields, presents
facts and requires a fresh human confirmation. Model arguments are strictly
validated; decimal INR strings become integer paise without floating-point money.

One model request has a 3.5-second server deadline and a 4.5-second client budget,
including the response body. Failure or invalid output falls back locally and
opens a 30-second circuit breaker. No model retries or automatic write retries.
Leaving Speak, hiding the page or revoking model consent cancels interpretation.
Interpretation duration and fallback outcomes remain available on the session object for development.
These deadlines are bounds, not measured response-time promises.

## Optional LiveKit streaming voice (local development)

The existing tap-to-record and typed workflows do not require LiveKit. For an
interruptible continuous session, run a LiveKit server and the separate Python
worker. This adapts the native session/lifecycle patterns from Voice-Starter main;
see [third-party notices](THIRD_PARTY_NOTICES.md).

1. Run your local LiveKit server (`livekit-server --dev`), or configure a LiveKit
   project. Set `LIVEKIT_ENABLED=true`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
   `LIVEKIT_API_SECRET` and `SARVAM_API_KEY` in the root `.env`.
2. Install Python/worker dependencies from the repository root:

   ```powershell
   uv sync --directory voice-worker --locked --python 3.13
   cd voice-worker
   uv run python agent.py download-files
   uv run python agent.py dev
   ```

3. In another terminal at the repository root, run `npm run dev`. Open the app,
   select your language, and choose **Start voice conversation**. Review the
   per-session microphone and readback consent. Wait for the agent readiness
   handshake; the microphone opens only after the worker is ready. End the session
   to stop capture. Hiding/leaving the screen or changing language also closes it.

The worker loads the root `.env`. Its STT/TTS model and voice can be overridden
with `LIVEKIT_STT_MODEL`, `LIVEKIT_TTS_MODEL` and `LIVEKIT_TTS_SPEAKER`.
Ordinary Sarvam WebSocket STT is the default; `SARVAM_REALTIME=true` explicitly
selects the separately subscribed realtime API. Worker dependencies are pinned in
`voice-worker/uv.lock`. Never commit keys or private audio.

The path is microphone ? LiveKit/Sarvam streaming STT ? bounded browser RPC ?
local interpreter or optional Node model tool call ? browser ledger controller ?
verified localized reply ? Sarvam streaming TTS ? LiveKit audio. There is one
interpretation path and no second model loop in the worker. Browser RPCs accept
only the room's agent, bound input size, reject conflicting turn IDs and share
in-flight duplicate results. The notebook remains authoritative in IndexedDB.

Sessions are capped at five minutes and 50 final turns; speech provider retries
are disabled. RPC timeouts are not narrated as saved or retried automatically.
The existing Node provider-call limiter covers HTTP speech/model calls and session
issuance, not each native worker speech operation; worker caps and provider-side
quotas apply separately. There is no raw-audio recording or notebook persistence
in the worker. The optional SDK is loaded only when starting a live session.

**The anonymous token issuer is disabled in production**, matching Voice-Starter's
boundary. Public streaming deployment needs authenticated token issuance and
account-level quotas. The production Docker app supports local/optional LLM and
HTTP speech modes; it does not deploy the separate LiveKit server/worker.

Offline worker checks:

```powershell
uv run --directory voice-worker python -m unittest discover -s . -v
```

Live paid-provider audio, pronunciation, network interruption and device latency
still require actual credentials and microphones. Offline SDK tests and mocked
browser speech do not establish those results.


### Sketch-based screens and voice queries

Home has three lifetime totals and a bounded voice panel above recent transactions.
The chevron expands/collapses the conversation; capture, playback and new turns open
it automatically. A collapsed panel keeps the latest reply visible. The page itself
scrolls, while the conversation keeps a separate bounded window. Reduced-motion
preferences disable the wave and message movement.

Employer history has an employer selector, staged date controls and a full-screen
transaction view. Statements offer all time, 1/2/3 weeks, 1/2 months and 1 year,
plus editable dates and Apply. PDF/share actions sit after the scrollable preview.

Voice and typed questions share the same read path. Examples:
- “How much has Sharma paid me in the last five days?”
- “One month ago” as a follow-up to that employer/payment query.
- “How much total do all employers owe me?”
- “How much have Sharma and Anjali received in the last six days?”

Last N days includes today. N months ago means the entire past calendar month;
last N months uses a rolling calendar-month interval. Answers state their dates.
Payments/earnings use the selected interval. Outstanding balance is the closing
balance at the end date, carrying earlier debt forward; it does not claim to
allocate a payment to a particular month's work. Advances do not cancel money
owed by another employer in an all-employer total.

The optional model proposes metric, employer IDs and inclusive dates. The same
local ledger computes every amount; no transaction history is sent to the model.
Only the previous structured query is included for follow-ups. Without a model,
the bounded English/Telugu/Hindi grammar supports these date/count queries and
asks for clarification on unsupported or ambiguous time expressions. It is not
an unrestricted conversational language model.

The revised reference palette uses #E9F5FF surfaces, restrained #4D96FF action
accents, indigo user bubbles and sand assistant bubbles. Navigation uses a
desaturated charcoal blue. Lucide React supplies the shared shell/voice icons.
The curved blur above the chat is a text-exit treatment, not a waveform.
A manual collapse persists through recognition, reply and playback of that
capture; a fresh capture/session or typed submission opens the panel again.

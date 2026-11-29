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
2. **Review.** The deterministic parser extracts the employer, work, amounts and date. Sakshi asks short questions when it needs more information. A combined command previews earnings and payments separately, with the net change.
3. **Confirm.** Say a confirmation or use **Yes, save** after reviewing the draft. Changes return the conversation to review. Any active entry for the same employer, date and kind triggers an explicit add/correct/same question, even if its amount differs. Bare yes cannot choose. Corrections select one existing record and read back old and new amounts before a fresh confirmation. Skipping one duplicate part keeps the other part for review.
4. **Save.** A single IndexedDB write adds the confirmed rows. Command IDs make retries idempotent. Browsers with Web Locks also serialize duplicate checks across tabs. Corrections add a reversal and replacement, preserving the original.
5. **Review and share.** Ledger shows each employer's history and balance. Statement shows entries, opening and closing balances, period totals and the worker-maintained-record notice. WhatsApp opens a draft for the selected employer. The PDF action opens the browser print dialog.

## Code map

| Code | Responsibility |
| --- | --- |
| `src/nlu`, `src/conversation`, `src/i18n` | Deterministic interpretation, conversation state and language-specific replies |
| `src/domain`, `src/storage` | Integer-paise ledger, append-only history, statement calculation and persistence |
| `src/voice`, `server` | Speech provider adapters, request bounds, timing and the credentialed Sarvam proxy |
| `src/ui`, `public` | Three screens, isolated practice and the offline app shell |

The domain owns all arithmetic and can run without React, a network connection or a speech provider. Practice uses an independent, in-memory ledger that resets when you exit it.

## Voice contract

The server uses Saaras `saaras:v4` in `codemix` mode, with employer names and aliases serialized as a JSON array in the multipart `keyterms` field. Bulbul `bulbul:v4-flash` uses `language_code` and documented conversational voices for Telugu, Hindi, and English. Audio clips are sent to the configured speech provider and the app does not retain them. [Saaras REST](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/rest-api) · [Keyterms](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/how-to/keyterms) · [Bulbul REST](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/rest-api) · [Voice catalog](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices)

## Boundaries and verification

- Live Sarvam audio and device latency require a valid key, microphone and speaker. The **Voice timings** panel reports samples collected on the device.
- Browser speech availability and offline synthesis depend on device voices and the browser. The typed workflow and cached ledger are independent of speech services.
- Date speech covers today and yesterday. For work and payment on different dates, enter two commands. Use the screen's date controls for statement ranges and ledger filtering.
- The parser covers the demo phrases, common regional number words and Indian currency formatting. Open-ended language, compound number variants and some code-mixed clauses may need rephrasing or typing. Navigation, core Speak controls and spoken replies follow the selected language. Controls, recovery messages, statement headings and shared statement text follow the selected language. Fluent-speaker review remains important.
- PDF is browser print-to-PDF. The system fonts and printer settings affect the result. WhatsApp handoff needs connectivity and an explicit send.
- OTP, authentication, cloud sync, automated backups, reminders, salary automation, the optional LLM resolver and continuous duplex audio are deferred.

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
including response bodies. Both fall back without automatically retrying paid
provider calls. Playback has a watchdog, and a partly spoken reply is never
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
Enable **Allow cloud readback** under **Speak > Settings** to permit replies
(including employer names and amounts) to be sent to Sarvam or the browser voice
service. Turning it off interrupts playback and blocks subsequent speech requests.
Microphone consent is specific to the selected provider. If capture fails, switching
to browser recognition requires a separate consent dialog; typing stays available.

import express from "express";
import fs from "node:fs";
import path from "node:path";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

const PORT = Number(process.env.PORT ?? 8787);
const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_BASE_URL ?? "https://api.sarvam.ai";
const STT_MODEL = process.env.SARVAM_STT_MODEL ?? "saaras:v4";
const STT_MODE = process.env.SARVAM_STT_MODE ?? "codemix";
const TTS_MODEL = process.env.SARVAM_TTS_MODEL ?? "bulbul:v4-flash";
const SPEAKERS: Record<string, string | undefined> = { "te-IN": process.env.SARVAM_SPEAKER_TE || "kavitha_te_conversation", "hi-IN": process.env.SARVAM_SPEAKER_HI || "roopa_hi_conversational", "en-IN": process.env.SARVAM_SPEAKER_EN || "sanchita_en_companion" };
const LANGS = new Set(["te-IN", "hi-IN", "en-IN"]);
const TIMEOUT_MS = 15000;

function upstreamSignal(res: express.Response): AbortSignal {
  const client = new AbortController();
  res.once("close", () => client.abort());
  return AbortSignal.any([client.signal, AbortSignal.timeout(TIMEOUT_MS)]);
}

const app = express();
app.disable("x-powered-by");

// Minimal in-memory rate limit: 40 requests / minute / IP.
const hits = new Map<string, { n: number; reset: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) if (entry.reset <= now) hits.delete(ip);
}, 60_000).unref();
app.use("/api", (req, res, next) => {
  const ip = req.ip ?? "?";
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) hits.set(ip, { n: 1, reset: now + 60000 });
  else if (++h.n > 40) return res.status(429).json({ error: "Too many requests" });
  next();
});

app.get("/api/health", (_req, res) => res.json({ sarvam: !!KEY }));

app.post("/api/stt", express.raw({ type: () => true, limit: "2mb" }), async (req, res) => {
  if (!KEY) return res.status(503).json({ error: "Voice service not configured" });
  const lang = String(req.query.lang ?? "");
  if (!LANGS.has(lang)) return res.status(400).json({ error: "Unsupported language" });
  if (!Buffer.isBuffer(req.body) || req.body.length < 200) return res.status(400).json({ error: "No audio" });
  const keyterms = [...new Set(
    String(req.headers["x-sakshi-keyterms"] ?? "").split(",").slice(0, 50).flatMap((term) => {
      try {
        const decoded = decodeURIComponent(term).trim();
        return decoded && decoded.length <= 64 ? [decoded] : [];
      } catch { return []; }
    }),
  )];
  const mime = String(req.headers["content-type"] ?? "").split(";")[0];
  const extension = new Map([["audio/webm", "webm"], ["audio/ogg", "ogg"], ["audio/mp4", "mp4"], ["audio/wav", "wav"]]).get(mime);
  if (!extension) return res.status(415).json({ error: "Unsupported audio format" });
  try {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(req.body)], { type: mime }), `audio.${extension}`);
    form.append("model", STT_MODEL);
    form.append("mode", STT_MODE);
    form.append("language_code", lang);
    if (keyterms.length && STT_MODEL === "saaras:v4") form.append("keyterms", JSON.stringify(keyterms));
    const r = await fetch(`${BASE}/speech-to-text`, { method: "POST", headers: { "api-subscription-key": KEY }, body: form, signal: upstreamSignal(res) });
    if (!r.ok) return res.status(502).json({ error: `Upstream STT ${r.status}` });
    const j = (await r.json()) as { transcript?: string };
    res.json({ transcript: j.transcript ?? "" }); // audio is never stored or logged
  } catch {
    res.status(504).json({ error: "STT timeout or failure" });
  }
});

app.post("/api/tts", express.json({ limit: "10kb" }), async (req, res) => {
  if (!KEY) return res.status(503).json({ error: "Voice service not configured" });
  const { text, lang } = req.body ?? {};
  if (typeof text !== "string" || !text.trim() || text.length > 500 || !LANGS.has(lang)) return res.status(400).json({ error: "Invalid request" });
  try {
    const body: Record<string, unknown> = { text, language_code: lang, model: TTS_MODEL };
    if (SPEAKERS[lang]) body.speaker = SPEAKERS[lang];
    const r = await fetch(`${BASE}/text-to-speech`, { method: "POST", headers: { "api-subscription-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: upstreamSignal(res) });
    if (!r.ok) return res.status(502).json({ error: `Upstream TTS ${r.status}` });
    const j = (await r.json()) as { audios?: string[] };
    if (!j.audios?.[0]) return res.status(502).json({ error: "Empty audio" });
    res.json({ audio: j.audios[0], mime: "audio/wav" });
  } catch {
    res.status(504).json({ error: "TTS timeout or failure" });
  }
});

const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use((error: { type?: string; status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  if (error.status === 413) return res.status(413).json({ error: "Request too large" });
  if (error.status === 400) return res.status(400).json({ error: "Invalid request body" });
  return res.status(500).json({ error: "Unexpected server error" });
});

app.listen(PORT, () => console.log(`Sakshi API on :${PORT} — Sarvam ${KEY ? "ENABLED" : "disabled (zero-key mode)"}`));

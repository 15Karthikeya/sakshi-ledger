import express from "express";
import fs from "node:fs";
import path from "node:path";
import { VoiceGuard } from "./voiceGuard.js";
import { issueVoiceSession, liveVoiceAvailable } from "./livekit.js";
import { createAuthRouter } from "./auth.js";
import {
  acceptRuntimeState,
  runtimeState,
  engineReady,
  canStartVoice,
} from "./runtimeHealth.js";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

const PORT = Number(process.env.PORT ?? 8787);
const LANGS = new Set(["te-IN", "hi-IN", "en-IN"]);

const app = express();
app.disable("x-powered-by");
// Set only to the exact proxy addresses/subnets that your deployment controls.
if (process.env.TRUST_PROXY)
  app.set(
    "trust proxy",
    process.env.TRUST_PROXY.split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );
const limit = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
};
const voiceGuard = new VoiceGuard({
  perIpMinute: limit("VOICE_IP_PER_MINUTE", 40),
  globalMinute: limit("VOICE_GLOBAL_PER_MINUTE", 200),
  daily: limit("VOICE_DAILY_REQUESTS", 1000),
  concurrent: limit("VOICE_CONCURRENCY", 8),
});
function reserve(req: express.Request, res: express.Response): boolean {
  if (res.destroyed || res.writableEnded) return false;
  const lease = voiceGuard.claim(req.ip ?? "unknown");
  if (!lease.release) {
    res.setHeader("Retry-After", lease.retryAfter);
    res.status(lease.status).json({
      error: "Voice service busy or usage limit reached. Typing still works.",
    });
    return false;
  }
  res.once("close", lease.release);
  return true;
}
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader(
    "Permissions-Policy",
    "microphone=(self), camera=(), geolocation=()",
  );
  next();
});

// Minimal in-memory rate limit: 40 requests / minute / IP.
const hits = new Map<string, { n: number; reset: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) if (entry.reset <= now) hits.delete(ip);
}, 60_000).unref();
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET" && req.path === "/health") return next();
  if (req.get("Sec-Fetch-Site") === "cross-site")
    return res
      .status(403)
      .json({ error: "Cross-site voice requests are not allowed" });
  const ip = req.ip ?? "?";
  const now = Date.now();
  const h = hits.get(ip);
  if (!h && hits.size >= 10000)
    return res.status(429).json({ error: "Too many clients" });
  if (!h || h.reset < now) hits.set(ip, { n: 1, reset: now + 60000 });
  else if (++h.n > 40)
    return res.status(429).json({ error: "Too many requests" });
  next();
});

app.get("/api/health", (_req, res) => {
  const runtime = runtimeState();
  const available = liveVoiceAvailable() && engineReady();
  res.json({
    // Compatibility fields describe engine readiness, never an inference probe.
    sarvam: false,
    llm: available,
    livekit: available,
    engine: "voice-starter",
    status: !runtime.enabled ? "local" : available ? "ready" : "degraded",
    services: { api: "ready", media: runtime.media, worker: runtime.worker },
    voice: {
      enabled: runtime.enabled,
      textReady: available,
      speechReady: available && runtime.providers.stt && runtime.providers.tts,
      providersConfigured: runtime.providers,
      inference: "not_probed",
      reason: runtime.reason,
    },
  });
});
app.use("/api/auth", createAuthRouter());
app.post(
  "/api/voice-session",
  express.json({ limit: "1kb" }),
  async (req, res) => {
    if (!liveVoiceAvailable())
      return res.status(403).json({
        error: "Live voice is available only in configured local development",
      });
    if (
      req.get("X-Sakshi-Cloud-Consent") !== "on" ||
      !LANGS.has(req.body?.lang) ||
      (req.body.audio !== undefined && typeof req.body.audio !== "boolean") ||
      (req.body.textOnly !== undefined &&
        typeof req.body.textOnly !== "boolean")
    )
      return res
        .status(400)
        .json({ error: "Voice consent and language required" });
    if (!canStartVoice(req.body.textOnly === true, req.body.audio !== false))
      return res.status(503).json({
        error:
          "Voice services are not ready. Check the backend terminal or type your entry.",
        reason: runtimeState().reason,
      });
    if (!reserve(req, res)) return;
    try {
      return res.json(
        await issueVoiceSession(
          req.body.lang,
          process.env,
          req.body.audio !== false,
          req.body.textOnly === true,
        ),
      );
    } catch {
      return res
        .status(503)
        .json({ error: "Could not start voice conversation" });
    }
  },
);
// Provider inference belongs exclusively to the native Voice-Starter session.
// Removed endpoints cannot silently start a second paid STT/LLM/TTS pipeline.
const dist = path.resolve("dist");
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Unknown API route" }),
);
if (fs.existsSync(dist)) {
  app.use(
    express.static(dist, {
      setHeaders: (res, file) => {
        if (file.endsWith("sw.js") || file.endsWith("index.html"))
          res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  app.get("*", (_req, res) => {
    if (_req.path.startsWith("/assets/") || path.extname(_req.path))
      return res.status(404).end();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(dist, "index.html"));
  });
}

app.use(
  (
    error: { type?: string; status?: number },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (res.headersSent) return next(error);
    if (error.status === 413)
      return res.status(413).json({ error: "Request too large" });
    if (error.status === 400)
      return res.status(400).json({ error: "Invalid request body" });
    return res.status(500).json({ error: "Unexpected server error" });
  },
);

// Local development must not expose an anonymous token issuer on the LAN.
const host = process.env.NODE_ENV === "development" ? "127.0.0.1" : "0.0.0.0";
const server = app.listen(PORT, host, () => {
  console.log(`Sakshi API on ${host}:${PORT}`);
  if (process.connected) process.send?.({ type: "api-ready" });
});
let closing = false;
function close() {
  if (closing) return;
  closing = true;
  const force = setTimeout(() => server.closeAllConnections(), 5000);
  force.unref();
  server.close(() => {
    clearTimeout(force);
    if (process.connected) process.disconnect();
  });
}
process.on("message", (message: unknown) => {
  if (!message || typeof message !== "object") return;
  const value = message as { type?: string; state?: unknown };
  if (
    value.type === "runtime-state" &&
    process.env.SAKSHI_MANAGED_BACKEND === "true"
  )
    acceptRuntimeState(value.state);
  if (value.type === "shutdown") close();
});
process.on("disconnect", close);
process.on("SIGINT", close);
process.on("SIGTERM", close);

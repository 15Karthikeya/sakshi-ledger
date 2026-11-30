import { createHmac, randomBytes } from "node:crypto";
import { Router, json, type Request, type Response } from "express";
import type { OtpProvider } from "./otpProvider.js";
import { configuredOtp } from "./otpProvider.js";

const MINUTE = 60_000;
const OTP_TTL = 5 * MINUTE;
const RESEND_DELAY = MINUTE;
const SESSION_TTL = 12 * 60 * MINUTE;
const MAX_ATTEMPTS = 5;
const CHALLENGE = "sakshi_otp";
const SESSION = "sakshi_session";
const COOKIE = { httpOnly: true, sameSite: "strict" as const, path: "/api/auth" };
type Challenge = {
  phone: string;
  reference: string;
  expiresAt: number;
  resendAt: number;
  attempts: number;
  busy: boolean;
};
type AccountSession = { id: string; expiresAt: number };

function cookie(req: Request, name: string) {
  const prefix = name + "=";
  const value = req.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : "";
}

function localRequest(req: Request) {
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"];
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, "") ?? "";
  return process.env.NODE_ENV === "development" &&
    loopback.includes(remote) && loopback.includes(req.hostname);
}

function sameOrigin(req: Request) {
  const origin = req.get("origin");
  if (!origin || req.get("sec-fetch-site") === "cross-site") return false;
  try {
    return new URL(origin).origin === `${req.protocol}://${req.get("host")}`;
  } catch {
    return false;
  }
}

function rateLimit() {
  const buckets = new Map<string, { count: number; expiresAt: number }>();
  return {
    prune(now: number) {
      for (const [key, bucket] of buckets) if (bucket.expiresAt <= now) buckets.delete(key);
    },
    take(key: string, cap: number, windowMs: number, now: number) {
      const current = buckets.get(key);
      if (current && current.expiresAt > now) {
        if (current.count >= cap) return current.expiresAt - now;
        current.count++;
        return 0;
      }
      if (buckets.size >= 10_000) return windowMs;
      buckets.set(key, { count: 1, expiresAt: now + windowMs });
      return 0;
    },
  };
}

export function createAuthRouter({
  provider = configuredOtp(process.env),
  secret = process.env.AUTH_ACCOUNT_SECRET,
  now = Date.now,
}: { provider?: OtpProvider; secret?: string; now?: () => number } = {}) {
  const auth = Router();
  const accountSecret = secret && /^[a-f0-9]{64}$/i.test(secret)
    ? secret
    : provider?.mode === "demo" ? "sakshi-local-demo-account-v1" : undefined;
  const challenges = new Map<string, Challenge>();
  const sessions = new Map<string, AccountSession>();
  const attempts = rateLimit();
  let nextCleanup = 0;
  const opaque = () => randomBytes(32).toString("hex");
  const digest = (value: string) => createHmac("sha256", accountSecret!).update(value).digest("hex");
  const activeProvider = (req: Request) => {
    if (!accountSecret || !provider) return;
    if (provider.mode === "demo") return localRequest(req) ? provider : undefined;
    return req.secure || localRequest(req) ? provider : undefined;
  };
  const details = ({ phone, expiresAt, resendAt }: Challenge) =>
    ({ phone, expiresAt, resendAt });
  const setCookie = (req: Request, res: Response, name: string, value: string, maxAge: number) =>
    res.cookie(name, value, { ...COOKIE, secure: req.secure, maxAge });
  const clearCookie = (req: Request, res: Response, name: string) =>
    res.clearCookie(name, { ...COOKIE, secure: req.secure });
  const limited = (res: Response, wait: number) => res
    .set("Retry-After", String(Math.ceil(wait / 1000)))
    .status(429).json({ error: "rate_limited", retryAfterMs: wait });

  auth.use((req, res, next) => {
    const time = now();
    if (time >= nextCleanup) {
      for (const [id, item] of challenges) if (item.expiresAt <= time) challenges.delete(id);
      for (const [id, item] of sessions) if (item.expiresAt <= time) sessions.delete(id);
      attempts.prune(time);
      nextCleanup = time + MINUTE;
    }
    if (req.method !== "GET" && !sameOrigin(req))
      return res.status(403).json({ error: "request_rejected" });
    next();
  });
  auth.use(json({ limit: "1kb" }));

  auth.get("/session", (req, res) => {
    const current = activeProvider(req);
    const account = sessions.get(cookie(req, SESSION));
    const challenge = challenges.get(cookie(req, CHALLENGE));
    res.json({
      mode: current?.mode ?? "off",
      account: current && account && account.expiresAt > now() ? account : null,
      challenge: current && challenge && challenge.expiresAt > now() ? details(challenge) : null,
    });
  });

  auth.post("/challenge", async (req, res) => {
    const sender = activeProvider(req);
    if (!sender) return res.status(503).json({ error: "otp_unavailable" });
    const input = req.body?.phone;
    if (typeof input !== "string" || !/^[6-9][0-9]{9}$/.test(input))
      return res.status(400).json({ error: "invalid_phone" });
    const phone = "+91" + input;
    const time = now();
    const previousId = cookie(req, CHALLENGE);
    const previous = challenges.get(previousId);
    if (previous?.busy) return res.status(409).json({ error: "request_pending" });
    if (previous?.phone === phone && previous.resendAt > time)
      return limited(res, previous.resendAt - time);
    const ipWait = attempts.take(`send-ip:${req.ip}`, 8, 10 * MINUTE, time);
    const phoneWait = ipWait || attempts.take(`send-phone:${digest(phone)}`, 1, RESEND_DELAY, time);
    const dailyWait = phoneWait || attempts.take(`daily-phone:${digest(phone)}`, 6, 24 * 60 * MINUTE, time);
    const globalWait = dailyWait || attempts.take("send-global", 60, MINUTE, time);
    if (globalWait) return limited(res, globalWait);

    // Keep one in-flight request per challenge and publish only after the provider accepts it.
    const id = opaque();
    const pending = { phone, reference: "", expiresAt: time + OTP_TTL,
      resendAt: time + RESEND_DELAY, attempts: 0, busy: true };
    challenges.set(id, pending);
    if (previous) previous.busy = true;
    try {
      pending.reference = await sender.start(phone);
      if (previous && challenges.get(previousId) !== previous) {
        challenges.delete(id);
        return res.status(409).json({ error: "request_pending" });
      }
      challenges.delete(previousId);
      pending.busy = false;
      pending.expiresAt = now() + OTP_TTL;
      pending.resendAt = now() + RESEND_DELAY;
      setCookie(req, res, CHALLENGE, id, OTP_TTL);
      return res.status(202).json({ mode: sender.mode, ...details(pending) });
    } catch {
      challenges.delete(id);
      if (previous) previous.busy = false;
      return res.status(503).json({ error: "delivery_failed" });
    }
  });

  auth.post("/verify", async (req, res) => {
    const verifier = activeProvider(req);
    if (!verifier) return res.status(503).json({ error: "otp_unavailable" });
    const code = req.body?.code;
    if (typeof code !== "string" || !/^[0-9]{6}$/.test(code))
      return res.status(400).json({ error: "invalid_code" });
    const id = cookie(req, CHALLENGE);
    const challenge = challenges.get(id);
    const time = now();
    if (!challenge || challenge.expiresAt <= time)
      return res.status(410).json({ error: "code_expired" });
    if (challenge.busy) return res.status(409).json({ error: "request_pending" });
    if (challenge.attempts >= MAX_ATTEMPTS)
      return res.status(429).json({ error: "attempts_exhausted" });
    const wait = attempts.take(`verify-phone:${digest(challenge.phone)}`, 10, 10 * MINUTE, time) ||
      attempts.take(`verify-ip:${req.ip}`, 30, 10 * MINUTE, time);
    if (wait) return limited(res, wait);
    challenge.attempts++;
    challenge.busy = true;
    try {
      if (!(await verifier.check(challenge.reference, code)))
        return res.status(400).json({ error: "invalid_code" });
      if (challenges.get(id) !== challenge || challenge.expiresAt <= now())
        return res.status(410).json({ error: "code_expired" });
      challenges.delete(id);
      sessions.delete(cookie(req, SESSION));
      const token = opaque();
      const account = {
        id: digest(`${verifier.mode}:${challenge.phone}`),
        expiresAt: now() + SESSION_TTL,
      };
      sessions.set(token, account);
      clearCookie(req, res, CHALLENGE);
      setCookie(req, res, SESSION, token, SESSION_TTL);
      return res.json({ account });
    } catch {
      return res.status(503).json({ error: "verification_failed" });
    } finally {
      challenge.busy = false;
    }
  });

  auth.delete("/challenge", (req, res) => {
    challenges.delete(cookie(req, CHALLENGE));
    clearCookie(req, res, CHALLENGE);
    res.status(204).end();
  });
  auth.delete("/session", (req, res) => {
    sessions.delete(cookie(req, SESSION));
    challenges.delete(cookie(req, CHALLENGE));
    clearCookie(req, res, SESSION);
    clearCookie(req, res, CHALLENGE);
    res.status(204).end();
  });
  return auth;
}

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createHash } from "node:crypto";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const runtime = path.join(root, "voice-runtime");
export const local = path.join(root, ".local");
export const python = path.join(
  runtime,
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
export const livekitVersion = "1.13.11";
export const readEnv = (file) =>
  fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {};

export function configuration() {
  // Legacy worker env is migrated by setup, never silently merged at runtime.
  const env = { ...readEnv(path.join(root, ".env")), ...process.env };
  const defaults = {
    PORT: "8787",
    LIVEKIT_ENABLED: "false",
    LIVEKIT_URL: "ws://127.0.0.1:7880",
    LIVEKIT_API_KEY: "devkey",
    LIVEKIT_API_SECRET: "secret",
    AGENT_NAME: "sakshi-voice",
    VOICE_WORKER_PORT: "8788",
    USE_CASE: "sakshi",
  };
  for (const [key, value] of Object.entries(defaults))
    if (!env[key]?.trim()) env[key] = value;
  env.NODE_ENV = "development";
  env.SAKSHI_MANAGED_BACKEND = "true";
  env.VOICE_WORKER_HOST = "127.0.0.1";
  for (const key of ["PORT", "VOICE_WORKER_PORT"]) {
    const n = Number(env[key]);
    if (!Number.isInteger(n) || n < 1024 || n > 65535)
      throw new Error(`${key} must be a port from 1024 to 65535.`);
  }
  const media = new URL(env.LIVEKIT_URL);
  if (
    media.protocol !== "ws:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(media.hostname) ||
    media.username ||
    media.password ||
    media.pathname !== "/" ||
    media.search ||
    media.hash
  ) {
    throw new Error(
      "Managed local media requires a plain loopback ws:// LIVEKIT_URL. No Cloud account is needed.",
    );
  }
  media.hostname = "127.0.0.1";
  if (!media.port) media.port = "7880";
  const mediaPort = Number(media.port);
  if (
    mediaPort < 1024 ||
    mediaPort > 65533 ||
    new Set([
      mediaPort,
      mediaPort + 1,
      mediaPort + 2,
      Number(env.PORT),
      Number(env.VOICE_WORKER_PORT),
    ]).size !== 5
  ) {
    throw new Error(
      "API, worker health, and the three consecutive media ports must be distinct and unprivileged.",
    );
  }
  env.LIVEKIT_URL = media.toString().replace(/\/$/, "");
  if (env.AGENT_NAME !== "sakshi-voice")
    throw new Error("AGENT_NAME must match Sakshi dispatch: sakshi-voice.");
  return env;
}

export function setupFingerprint() {
  const hash = createHash("sha256");
  for (const name of ["pyproject.toml", "uv.lock"])
    hash.update(fs.readFileSync(path.join(runtime, name)));
  hash.update(`${process.platform}:${process.arch}:python-3.13`);
  return hash.digest("hex");
}

export function setupCurrent() {
  try {
    return (
      fs.existsSync(python) &&
      JSON.parse(fs.readFileSync(path.join(local, "voice-setup.json"), "utf8"))
        .fingerprint === setupFingerprint()
    );
  } catch {
    return false;
  }
}

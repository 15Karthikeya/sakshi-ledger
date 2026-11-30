import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";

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

export function configuration({ strictVoice = true } = {}) {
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
  env.NODE_ENV = env.SAKSHI_CONTAINER === "true" ? "production" : "development";
  env.SAKSHI_MANAGED_BACKEND = "true";
  env.VOICE_WORKER_HOST = "127.0.0.1";
  const apiPort = Number(env.PORT);
  if (!Number.isInteger(apiPort) || apiPort < 1024 || apiPort > 65535)
    throw new Error("PORT must be a port from 1024 to 65535.");
  // Speech configuration is optional for the offline notebook/API. Setup still
  // validates it strictly; the backend reports degradation instead of crashing.
  try {
    if (env.SAKSHI_CONTAINER === "true") {
      env.LIVEKIT_HOST_IP = env.LIVEKIT_HOST_IP?.trim() || "127.0.0.1";
      if (!isIPv4(env.LIVEKIT_HOST_IP) || ["0.0.0.0", "255.255.255.255"].includes(env.LIVEKIT_HOST_IP))
        throw new Error("LIVEKIT_HOST_IP must be a reachable host IPv4 address.");
    }
    const workerPort = Number(env.VOICE_WORKER_PORT);
    if (!Number.isInteger(workerPort) || workerPort < 1024 || workerPort > 65535)
      throw new Error("Invalid voice worker port");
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
  } catch {
    if (strictVoice) throw new Error("Invalid local voice configuration. Check LIVEKIT_URL, LIVEKIT_HOST_IP (Docker), AGENT_NAME and distinct API/media/worker ports in root .env.");
    env.SAKSHI_VOICE_CONFIGURATION_ERROR = "invalid_voice_configuration";
  }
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

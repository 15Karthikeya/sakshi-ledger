// One application backend process owns API + media + the existing native engine.
// This supervises processes, not inference, turn detection, or conversation state.
import fs from "node:fs";
import path from "node:path";
import { RoomServiceClient } from "livekit-server-sdk";
import {
  root,
  runtime,
  python,
  configuration,
  setupCurrent,
} from "./lib/config.mjs";
import { findLiveKit, mediaConfig } from "./lib/livekit.mjs";
import {
  launch,
  capture,
  portOpen,
  waitUntil,
  alive,
  stop,
  lock,
} from "./lib/processes.mjs";

let release,
  api,
  worker,
  media,
  timer,
  stopping = false,
  closing;
let apiReady = false;
const state = {
  enabled: false,
  media: { status: "disabled", ownership: "none" },
  worker: { status: "disabled", ownership: "none" },
  providers: { stt: false, llm: false, tts: false },
  reason: "voice_disabled",
};
function publish() {
  if (api?.connected) api.send({ type: "runtime-state", state }, () => {});
}
function update(reason) {
  if (reason) state.reason = reason;
  publish();
}

async function shutdown(code = 0) {
  if (closing) return closing;
  stopping = true;
  clearInterval(timer);
  closing = (async () => {
    state.worker.status = "stopped";
    update("backend_stopping");
    await stop(worker, {
      request: () => worker.stdin.end("shutdown\n"),
      timeout: 180000,
    });
    await stop(api, {
      request: () => {
        if (api.connected) api.send({ type: "shutdown" }, () => {});
      },
      timeout: 10000,
    });
    // External media is never signaled or killed. Managed media stops last,
    // after the worker has drained and closed its sessions and the API is closed.
    await stop(media, { timeout: 10000 });
    release?.();
    process.exitCode = code;
  })();
  return closing;
}
for (const name of ["SIGINT", "SIGTERM"])
  process.on(name, () => {
    void shutdown();
  });

async function main() {
  release = lock("backend");
  const env = configuration({ strictVoice: false });
  state.enabled = env.LIVEKIT_ENABLED === "true";
  if (await portOpen(env.PORT))
    throw new Error(
      `API port ${env.PORT} is occupied. Close the previous Sakshi backend; no unrelated process will be stopped.`,
    );
  if (stopping) return;
  const apiArguments = env.SAKSHI_CONTAINER === "true"
    ? ["dist-server/server/index.js"]
    : ["--import", "tsx", "server/index.ts"];
  api = launch(process.execPath, apiArguments, {
    cwd: root,
    env,
    stdio: ["pipe", "inherit", "inherit", "ipc"],
  });
  api.on("message", (message) => {
    if (message?.type === "api-ready") {
      apiReady = true;
      publish();
    }
  });
  api.once("exit", () => {
    if (!stopping) {
      console.error("Sakshi API stopped; closing owned internal services.");
      void shutdown(1);
    }
  });
  if (
    !(await waitUntil(async () => apiReady, {
      child: api,
      canceled: () => stopping,
      timeout: 15000,
    }))
  ) {
    if (stopping) return;
    throw new Error(
      "The API could not start. Run npm ci if Node dependencies are missing.",
    );
  }
  console.log(`Sakshi backend API: http://127.0.0.1:${env.PORT}`);
  if (!state.enabled) {
    update("voice_disabled");
    console.log(
      "Local notebook mode. Set LIVEKIT_ENABLED=true and run npm run setup to enable voice.",
    );
    return;
  }

  try {
    if (env.SAKSHI_VOICE_CONFIGURATION_ERROR) throw new Error("invalid_voice_configuration");
    state.media.status = "starting";
    state.worker.status = "starting";
    update("starting_internal_services");
    if (!setupCurrent() || !fs.existsSync(python))
      throw new Error("setup_required");
    // Pure configuration check: no model/provider inference, no HTTP to providers.
    const config = await capture(
      python,
      ["-m", "app.cli", "providers", "doctor", "--offline"],
      // Cold Python/plugin imports can exceed 15s on Windows and Docker.
      // This is an offline startup probe, not a provider inference timeout.
      { cwd: runtime, env, timeout: 60000 },
    );
    if (config.code !== 0) throw new Error("voice_configuration_probe_failed");
    let report;
    try {
      report = JSON.parse(config.output);
    } catch {
      throw new Error("invalid_voice_configuration");
    }
    if (report.failure === "missing_credentials") throw new Error("missing_llm_credentials");
    if (
      !report.stages ||
      ![
        "configuration_valid_inference_not_tested",
        "missing_credentials",
      ].includes(report.result)
    )
      throw new Error("invalid_voice_configuration");
    for (const stage of report.stages)
      state.providers[stage.stage] = stage.credentials === "present";
    if (!state.providers.llm) throw new Error("missing_llm_credentials");
    if (await portOpen(env.VOICE_WORKER_PORT))
      throw new Error("worker_health_port_occupied");
    const service = new RoomServiceClient(
      env.LIVEKIT_URL.replace(/^ws/, "http"),
      env.LIVEKIT_API_KEY,
      env.LIVEKIT_API_SECRET,
      { requestTimeout: 2 },
    );
    const mediaReady = async () => {
      try {
        await service.listRooms();
        return true;
      } catch {
        return false;
      }
    };
    const mediaPort = new URL(env.LIVEKIT_URL).port;
    if (await portOpen(mediaPort)) {
      if (!(await mediaReady()))
        throw new Error("media_port_occupied_or_credentials_mismatch");
      state.media = { status: "ready", ownership: "external" };
      console.log(
        "Reusing the authenticated local LiveKit service; it will not be stopped on exit.",
      );
    } else {
      const binary = await findLiveKit(env);
      if (!binary) throw new Error("setup_required");
      if (stopping) return;
      media = launch(binary, ["--config", mediaConfig(env)], {
        cwd: root,
        env,
      });
      state.media.ownership = "managed";
      if (
        !(await waitUntil(mediaReady, {
          child: media,
          canceled: () => stopping,
        }))
      ) {
        if (stopping) return;
        throw new Error("media_startup_failed");
      }
      state.media.status = "ready";
    }
    if (stopping) return;
    publish();
    worker = launch(python, ["-m", "app.managed"], { cwd: runtime, env });
    state.worker.ownership = "managed";
    const workerReady = async () => {
      try {
        const response = await fetch(
          `http://127.0.0.1:${env.VOICE_WORKER_PORT}/`,
          { signal: AbortSignal.timeout(1500) },
        );
        return response.ok;
      } catch {
        return false;
      }
    };
    if (
      !(await waitUntil(workerReady, {
        child: worker,
        timeout: 60000,
        canceled: () => stopping,
      }))
    ) {
      if (stopping) return;
      throw new Error("worker_registration_failed");
    }
    state.worker.status = "ready";
    update(
      state.providers.stt && state.providers.tts
        ? "ready"
        : "speech_credentials_missing",
    );
    console.log(
      "Native voice engine registered. Provider inference is not tested during startup.",
    );
    let checking = false;
    timer = setInterval(async () => {
      if (checking || stopping) return;
      checking = true;
      try {
        const mediaStatus =
          (!media || alive(media)) && (await mediaReady())
            ? "ready"
            : "unavailable";
        const workerStatus =
          alive(worker) && (await workerReady()) ? "ready" : "unavailable";
        if (stopping) return;
        state.media.status = mediaStatus;
        state.worker.status = workerStatus;
        update(
          state.media.status !== "ready"
            ? "media_unavailable"
            : state.worker.status !== "ready"
              ? "worker_unavailable"
              : state.providers.stt && state.providers.tts
                ? "ready"
                : "speech_credentials_missing",
        );
      } finally {
        checking = false;
      }
    }, 3000);
  } catch (error) {
    if (stopping) return;
    state.media.status = "unavailable";
    state.worker.status = "unavailable";
    const known = new Set([
      "setup_required",
      "invalid_voice_configuration",
      "voice_configuration_probe_failed",
      "missing_llm_credentials",
      "worker_health_port_occupied",
      "media_port_occupied_or_credentials_mismatch",
      "media_startup_failed",
      "worker_registration_failed",
    ]);
    update(
      known.has(error.message)
        ? error.message
        : "internal_service_startup_failed",
    );
    await stop(worker, {
      request: () => worker.stdin.end("shutdown\n"),
      timeout: 180000,
    });
    await stop(media);
    console.error(
      `Voice unavailable (${state.reason}). The notebook API stays available. ${state.reason === "setup_required" ? "Run npm run setup once, then restart npm run backend." : "Check root .env and the internal-service output, then restart npm run backend."}`,
    );
  }
}

main().catch(async (error) => {
  // Never dump environment objects, raw provider responses, or credential URLs.
  console.error(error.message);
  await shutdown(1);
});

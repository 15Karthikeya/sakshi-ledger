import fs from "node:fs";
import path from "node:path";
import {
  readEnv,
  root,
  runtime,
  local,
  python,
  configuration,
  setupCurrent,
  setupFingerprint,
} from "./lib/config.mjs";
import { installLiveKit } from "./lib/livekit.mjs";
import { lock, run } from "./lib/processes.mjs";

let release, releaseBackend;
try {
  release = lock("setup");
  // Do not replace executables/environments underneath a running backend.
  releaseBackend = lock("backend");
  const target = path.join(root, ".env");
  const existed = fs.existsSync(target);
  if (!existed)
    fs.copyFileSync(path.join(root, ".env.example"), target);
  // Migration only: root nonblank values always win. Never print credentials.
  const current = existed ? readEnv(target) : {};
  const old = readEnv(path.join(runtime, ".env"));
  const additions = Object.entries(old).filter(
    ([key, value]) =>
      /^[A-Z][A-Z0-9_]*$/.test(key) && value?.trim() && !current[key]?.trim(),
  );
  if (additions.length) {
    fs.appendFileSync(
      target,
      "\n# Migrated once from the former worker environment. Root .env is authoritative.\n" +
        additions
          .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
          .join("\n") +
        "\n",
    );
    console.log(
      "Legacy worker settings migrated into root .env without displaying keys.",
    );
  }
  const env = configuration();
  if (env.LIVEKIT_ENABLED === "true") {
    await installLiveKit(env);
    try {
      await run("uv", ["--version"], { cwd: runtime });
    } catch {
      throw new Error(
        "Install uv first (Windows: winget install --id astral-sh.uv --exact), then rerun npm run setup.",
      );
    }
    if (!setupCurrent()) {
      await run("uv", ["sync", "--locked", "--group", "dev"], {
        cwd: runtime,
        env,
      });
      await run(python, ["-m", "app.main", "download-files"], {
        cwd: runtime,
        env,
      });
      fs.writeFileSync(
        path.join(local, "voice-setup.json"),
        JSON.stringify({ fingerprint: setupFingerprint() }),
      );
    } else
      console.log(
        "Locked Python dependencies and voice assets already prepared; skipping downloads.",
      );
  } else
    console.log(
      "Voice is disabled. Typed/offline notebook needs no Python or media installation.",
    );
  console.log(
    "Setup complete. Set your provider keys in root .env. Start npm run dev and npm run backend.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  releaseBackend?.();
  release?.();
}

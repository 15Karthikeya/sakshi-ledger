import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { local, livekitVersion } from "./config.mjs";
import { capture, run } from "./processes.mjs";

const executable =
  process.platform === "win32" ? "livekit-server.exe" : "livekit-server";
const destination = path.join(local, "livekit");
export async function findLiveKit(env) {
  const candidates = [
    env.LIVEKIT_BINARY,
    path.join(destination, executable),
    "livekit-server",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const result = await capture(candidate, ["--version"]);
      if (
        result.code === 0 &&
        new RegExp(`\\b${livekitVersion.replaceAll(".", "\\.")}\\b`).test(
          result.output,
        )
      )
        return candidate;
    } catch {
      /* Missing or incompatible binary: setup supplies the pinned release. */
    }
  }
  return undefined;
}

async function download(url, file) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(180000),
    redirect: "follow",
  });
  if (!response.ok || !response.body)
    throw new Error(
      "Could not download the official LiveKit release. Retry npm run setup.",
    );
  const pending = `${file}.download`;
  await pipeline(
    Readable.fromWeb(response.body),
    fs.createWriteStream(pending),
  );
  fs.renameSync(pending, file);
}

export async function installLiveKit(env) {
  const existing = await findLiveKit(env);
  if (existing) {
    console.log(`Reusing compatible LiveKit ${livekitVersion}.`);
    return existing;
  }
  const platform = { win32: "windows", linux: "linux", darwin: "darwin" }[
    process.platform
  ];
  const architecture = { x64: "amd64", arm64: "arm64" }[process.arch];
  if (!platform || !architecture)
    throw new Error(
      `Install LiveKit ${livekitVersion} for this platform and set LIVEKIT_BINARY.`,
    );
  fs.mkdirSync(destination, { recursive: true });
  const archiveName = `livekit_${livekitVersion}_${platform}_${architecture}.${platform === "windows" ? "zip" : "tar.gz"}`;
  const archive = path.join(destination, archiveName);
  const checksums = path.join(destination, `checksums-${livekitVersion}.txt`);
  const base = `https://github.com/livekit/livekit/releases/download/v${livekitVersion}`;
  if (!fs.existsSync(checksums))
    await download(`${base}/checksums.txt`, checksums);
  const line = fs
    .readFileSync(checksums, "utf8")
    .split(/\r?\n/)
    .find((value) => value.trim().split(/\s+/).at(-1) === archiveName);
  if (!line)
    throw new Error(
      "The official checksum list does not contain this platform release.",
    );
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const validArchive = () =>
    fs.existsSync(archive) &&
    createHash("sha256").update(fs.readFileSync(archive)).digest("hex") ===
      expected;
  if (!validArchive()) await download(`${base}/${archiveName}`, archive);
  if (!validArchive())
    throw new Error(
      "LiveKit SHA-256 mismatch; the archive will not be executed.",
    );
  // Extract official archives only after hash verification, never user-supplied archives.
  if (platform === "windows") {
    const quote = (value) => `'${value.replaceAll("'", "''")}'`;
    await run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(destination)} -Force`,
    ]);
  } else {
    await run("tar", ["-xzf", archive, "-C", destination]);
    fs.chmodSync(path.join(destination, executable), 0o755);
  }
  const installed = await findLiveKit(env);
  if (!installed)
    throw new Error(
      "The installed LiveKit binary could not report the supported version.",
    );
  console.log("Official LiveKit release checksum verified.");
  return installed;
}

export function mediaConfig(env) {
  const port = Number(new URL(env.LIVEKIT_URL).port);
  const target = path.join(destination, "runtime.yaml");
  fs.mkdirSync(destination, { recursive: true });
  // JSON is valid YAML. Quoting prevents credentials/config values becoming YAML syntax.
  const forceTcp = env.LIVEKIT_FORCE_TCP === "true";
  const config = {
    port,
    bind_addresses: [env.SAKSHI_CONTAINER === "true" ? "0.0.0.0" : "127.0.0.1"],
    keys: { [env.LIVEKIT_API_KEY]: env.LIVEKIT_API_SECRET },
    rtc: {
      node_ip: env.SAKSHI_CONTAINER === "true"
        ? env.LIVEKIT_HOST_IP || "127.0.0.1"
        : "127.0.0.1",
      ...(env.SAKSHI_CONTAINER === "true" ? { advertise_internal_ip: true } : {}),
      use_external_ip: false,
      enable_loopback_candidate: true,
      tcp_port: port + 1,
      udp_port: forceTcp ? 0 : port + 2,
      force_tcp: forceTcp,
    },
  };
  fs.writeFileSync(target, JSON.stringify(config, null, 2), { mode: 0o600 });
  return target;
}

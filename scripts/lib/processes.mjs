import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { local } from "./config.mjs";

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function launch(command, args, options = {}) {
  const child = spawn(command, args, {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "inherit", "inherit"],
    ...options,
  });
  child.spawnError = undefined;
  child.once("error", (error) => {
    child.spawnError = error;
  });
  child.stdin?.on("error", () => {}); // A child may exit while shutdown is queued.
  return child;
}

export async function run(command, args, options = {}) {
  const child = launch(command, args, options);
  const [code] = await once(child, "exit");
  if (code !== 0)
    throw new Error(
      `${path.basename(command)} failed. Review the preceding setup output.`,
    );
}

export async function capture(command, args, options = {}) {
  const child = launch(command, args, {
    timeout: 15000,
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk) => {
    if (output.length < 100000) output += chunk.toString();
  };
  child.stdout.on("data", collect);
  // Stderr deliberately not echoed: configuration/vendor errors can contain secrets.
  child.stderr.resume();
  // Wait for stdout to close as well as process exit so JSON is never truncated.
  const [code] = await once(child, "close");
  return { code, output };
}

export async function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({
      port: Number(port),
      host: "127.0.0.1",
    });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

export function alive(child) {
  return (
    !!child &&
    !child.spawnError &&
    child.exitCode === null &&
    child.signalCode === null
  );
}

export async function waitUntil(
  probe,
  { timeout = 45000, child, canceled = () => false } = {},
) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && !canceled()) {
    if (child && !alive(child)) return false;
    if (await probe()) return true;
    await delay(250);
  }
  return false;
}

export async function stop(child, { request, timeout = 15000 } = {}) {
  if (!alive(child)) return;
  if (request) {
    try {
      request();
    } catch {
      child.kill("SIGTERM");
    }
  } else child.kill("SIGTERM");
  const exited = await waitUntil(async () => !alive(child), { timeout });
  if (!exited && alive(child) && child.pid) {
    // Only this launcher's owned PID/tree; never stop a reused media service.
    if (process.platform === "win32")
      await run("taskkill", ["/PID", String(child.pid), "/T", "/F"]).catch(
        () => {},
      );
    else child.kill("SIGKILL");
  }
}

export function lock(name) {
  fs.mkdirSync(local, { recursive: true });
  const directory = path.join(local, `${name}.lock`);
  const owner = path.join(directory, "owner.json");
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let stale = false;
    try {
      const { pid } = JSON.parse(fs.readFileSync(owner, "utf8"));
      try {
        process.kill(pid, 0);
      } catch (e) {
        if (e.code === "ESRCH") stale = true;
        else throw e;
      }
    } catch {
      throw new Error(
        `Another ${name} operation owns .local/${name}.lock; close it before retrying.`,
      );
    }
    if (!stale)
      throw new Error(
        `Sakshi ${name} is already running. Use the existing terminal.`,
      );
    fs.unlinkSync(owner);
    fs.rmdirSync(directory);
    fs.mkdirSync(directory);
  }
  fs.writeFileSync(owner, JSON.stringify({ pid: process.pid }));
  return () => {
    try {
      if (JSON.parse(fs.readFileSync(owner, "utf8")).pid === process.pid) {
        fs.unlinkSync(owner);
        fs.rmdirSync(directory);
      }
    } catch {
      /* The OS may have removed a temporary directory during shutdown. */
    }
  };
}

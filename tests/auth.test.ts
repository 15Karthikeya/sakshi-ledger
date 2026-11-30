import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { createAuthRouter } from "../server/auth";
import { configuredOtp, demoOtp } from "../server/otpProvider";

async function testApi(enableDemo: boolean) {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AUTH_PROVIDER", "off");
  let time = Date.now();
  let code = "";
  const app = express();
  const provider = enableDemo
    ? demoOtp((message) => { code = message.slice(-6); })
    : undefined;
  app.use("/api/auth", createAuthRouter({ provider, now: () => time }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    advance: (ms: number) => { time += ms; },
    code: () => code,
    request(endpoint: string, method = "GET", data?: object, cookie = "", requestOrigin = origin) {
      return fetch(origin + "/api/auth/" + endpoint, {
        method, headers: { origin: requestOrigin, cookie, "Content-Type": "application/json" },
        body: data && JSON.stringify(data),
      });
    },
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

afterEach(() => vi.unstubAllEnvs());

it("keeps OTP off by default and rejects cross-origin requests", async () => {
  const api = await testApi(false);
  try {
    expect(await (await api.request("session")).json()).toEqual({
      mode: "off", account: null, challenge: null,
    });
    expect((await api.request("challenge", "POST", { phone: "9876543210" })).status).toBe(503);
    expect((await api.request("challenge", "POST", { phone: "9876543210" }, "", "https://example.org")).status).toBe(403);
    expect(configuredOtp({ AUTH_PROVIDER: "demo", NODE_ENV: "production" })).toBeUndefined();
  } finally { api.close(); }
});

it("binds a one-time code to its challenge, restores the session and revokes it", async () => {
  const api = await testApi(true);
  try {
    const start = await api.request("challenge", "POST", { phone: "9876543210" });
    expect(start.status).toBe(202);
    expect(await start.json()).toMatchObject({ mode: "demo", phone: "+919876543210" });
    const challenge = start.headers.get("set-cookie")!;
    expect(challenge).toContain("HttpOnly");
    expect(challenge).toContain("SameSite=Strict");
    const challengeCookie = challenge.split(";")[0];
    const code = api.code();
    expect((await api.request("verify", "POST", { code })).status).toBe(410);
    expect((await api.request("challenge", "POST", { phone: "9876543210" }, challengeCookie)).status).toBe(429);
    expect(await (await api.request("session", "GET", undefined, challengeCookie)).json()).toMatchObject({
      challenge: { phone: "+919876543210" }, account: null,
    });
    const wrong = code === "111111" ? "222222" : "111111";
    expect((await api.request("verify", "POST", { code: wrong }, challengeCookie)).status).toBe(400);
    const verified = await api.request("verify", "POST", { code }, challengeCookie);
    expect(verified.status).toBe(200);
    const { account } = await verified.json();
    expect(account.id).toMatch(/^[a-f0-9]{64}$/);
    const sessionCookie = verified.headers.get("set-cookie")
      ?.match(/sakshi_session=[a-f0-9]{64}/)?.[0] ?? "";
    expect((await api.request("verify", "POST", { code }, challengeCookie)).status).toBe(410);
    expect(await (await api.request("session", "GET", undefined, sessionCookie)).json()).toMatchObject({ account });
    expect((await api.request("session", "DELETE", undefined, sessionCookie)).status).toBe(204);
    expect(await (await api.request("session", "GET", undefined, sessionCookie)).json()).toMatchObject({ account: null });
  } finally { api.close(); }
});

it("rejects invalid numbers, locks a challenge after five tries and expires it", async () => {
  const api = await testApi(true);
  try {
    expect((await api.request("challenge", "POST", { phone: "1234567890" })).status).toBe(400);
    const start = await api.request("challenge", "POST", { phone: "9876543210" });
    const cookie = start.headers.get("set-cookie")!.split(";")[0];
    const wrong = api.code() === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++)
      expect((await api.request("verify", "POST", { code: wrong }, cookie)).status).toBe(400);
    expect((await api.request("verify", "POST", { code: api.code() }, cookie)).status).toBe(429);
    api.advance(5 * 60_000);
    expect((await api.request("verify", "POST", { code: api.code() }, cookie)).status).toBe(410);
  } finally { api.close(); }
});

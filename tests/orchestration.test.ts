import { afterEach, describe, expect, it, vi } from "vitest";
import { parseUtterance, type ParseContext } from "../src/nlu/parser";
import { commandToParsed } from "../src/nlu/commandAdapter";
import { decimalPaise, validateCommand } from "../src/conversation/commands";
import { liveVoiceAvailable, issueVoiceSession } from "../server/livekit";
import { TokenVerifier } from "livekit-server-sdk";
import { ConversationController } from "../src/conversation/controller";
import { setup } from "./helpers";

const ctx: ParseContext = {
  today: "2026-11-28",
  hasDraft: false,
  lang: "en-IN",
  employers: [{ id: "e", name: "Anjali", aliases: [] }],
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("compositional local interpretation", () => {
  it.each([
    "Anjali earned 750 received 125",
    "Anjali 750 earned 125 received",
    "Anjali received 125 earned 750",
    "Anjali 125 received 750 earned",
    "Anjali earned seven hundred fifty, received one hundred twenty five",
    "Anjali earned 750 and received 125",
  ])("binds roles independently of order: %s", (text) => {
    expect(parseUtterance(text, ctx)).toMatchObject({
      earnedPaise: 75000,
      paidPaise: 12500,
      extraAmounts: false,
    });
  });
  it.each(["Asha", "Nirmala", "Fatima", "Sunita"])(
    "recognizes a new name from the utterance: %s",
    (name) => {
      expect(
        parseUtterance(`${name} earned two hundred`, { ...ctx, employers: [] }),
      ).toMatchObject({
        employer: { status: "unknown", name },
        earnedPaise: 20000,
      });
    },
  );
  it("resolves script variants from notebook data without a surname substitution table", () => {
    const employers = [{ id: "n", name: "Nirmala", aliases: [] }];
    expect(
      parseUtterance("నిర్మల గారి ఇంట్లో 500 పని చేశాను", { ...ctx, employers })
        .employer,
    ).toMatchObject({ status: "match", employer: { id: "n" } });
    expect(
      parseUtterance("निर्मला जी से 200 मिले", { ...ctx, employers }).employer,
    ).toMatchObject({ status: "match", employer: { id: "n" } });
  });
  it("keeps collisions ambiguous and dates separate from money", () => {
    const employers = [
      { id: "a", name: "Rama", aliases: [] },
      { id: "b", name: "Ramu", aliases: [] },
    ];
    expect(
      parseUtterance("రామ గారి పని 500", { ...ctx, employers }).employer.status,
    ).toBe("ambiguous");
    expect(
      parseUtterance("Anjali earned 750 on 2026-11-20", ctx),
    ).toMatchObject({
      date: "2026-11-20",
      earnedPaise: 75000,
      extraAmounts: false,
    });
    expect(parseUtterance("Anjali received 125 3 days ago", ctx)).toMatchObject(
      { date: "2026-11-25", paidPaise: 12500, extraAmounts: false },
    );
  });
  it("asks instead of selecting competing amounts or dates", () => {
    expect(
      parseUtterance("Anjali worked a thousand and two hundred received", ctx),
    ).toMatchObject({
      neutralPaise: 120000,
      earnedPaise: undefined,
      paidPaise: undefined,
    });
    expect(parseUtterance("Anjali earned or received 500", ctx)).toMatchObject({
      neutralPaise: 50000,
      earnedPaise: undefined,
      paidPaise: undefined,
    });
    expect(parseUtterance("Anjali earned 500 or 600", ctx).extraAmounts).toBe(
      true,
    );
    expect(
      parseUtterance("Anjali earned 500 today and yesterday", ctx)
        .ambiguousDate,
    ).toBe(true);
    expect(
      parseUtterance("received 500, thanks", { ...ctx, employers: [] }).employer
        .status,
    ).toBe("none");
  });
});

describe("command boundary", () => {
  it("converts INR decimal strings exactly and rejects extra permissions", () => {
    expect(decimalPaise("500.25")).toBe(50025);
    for (const value of [
      "1e5",
      "-500",
      "0",
      "NaN",
      "500.123",
      "9007199254740999",
    ])
      expect(() => decimalPaise(value)).toThrow();
    expect(() =>
      validateCommand({
        operation: "prepare_entry",
        earned: "500",
        confirmed: true,
      }),
    ).toThrow();
    expect(() =>
      validateCommand({ operation: "commit", earned: "500" }),
    ).toThrow();
    expect(() =>
      commandToParsed(
        { operation: "prepare_entry", employerId: "invented", earned: "500" },
        "",
        ctx,
      ),
    ).toThrow();
    expect(() =>
      commandToParsed(
        { operation: "prepare_entry", date: "2027-01-01", earned: "500" },
        "",
        ctx,
      ),
    ).toThrow();
  });
  it("supports new multi-word employers and revisions without inheriting authorization", () => {
    expect(
      commandToParsed(
        {
          operation: "prepare_entry",
          employerName: "Nirmala Devi",
          earned: "500.25",
        },
        "",
        ctx,
      ),
    ).toMatchObject({
      intent: "LOG_WORK",
      employer: { status: "unknown", name: "Nirmala Devi" },
      yes: false,
      earnedPaise: 50025,
    });
    expect(
      commandToParsed(
        { operation: "revise_entry", amount: "600" },
        "that was 600",
        { ...ctx, hasDraft: true },
      ),
    ).toMatchObject({ intent: "CORRECT", neutralPaise: 60000, yes: false });
  });
});

describe("LiveKit token boundary", () => {
  const env = {
    NODE_ENV: "development",
    LIVEKIT_ENABLED: "true",
    LIVEKIT_URL: "ws://localhost:7880",
    LIVEKIT_API_KEY: "devkey",
    LIVEKIT_API_SECRET: "test-secret-must-be-at-least-32-characters",
    SARVAM_API_KEY: "test",
  };
  it("never issues anonymous room tokens in production or without explicit configuration", async () => {
    expect(liveVoiceAvailable({ ...env, NODE_ENV: "production" })).toBe(false);
    await expect(
      issueVoiceSession("en-IN", { ...env, NODE_ENV: "production" }),
    ).rejects.toThrow();
    expect(liveVoiceAvailable({})).toBe(false);
    expect(liveVoiceAvailable({ ...env, NODE_ENV: undefined })).toBe(false);
  });
  it("issues a unique, expiring room and microphone-only grant", async () => {
    const first = await issueVoiceSession("te-IN", env),
      second = await issueVoiceSession("te-IN", env);
    const verifier = new TokenVerifier(
      env.LIVEKIT_API_KEY,
      env.LIVEKIT_API_SECRET,
    );
    const a = await verifier.verify(first.token),
      b = await verifier.verify(second.token);
    expect(a.video?.room).not.toBe(b.video?.room);
    expect(a.video?.canPublishSources).toEqual(["microphone"]);
    expect(a.exp!).toBeGreaterThan(Math.floor(Date.now() / 1000) + 3595);
    expect(a.exp!).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 3600);
    expect(a.metadata).toBe(JSON.stringify({ lang: "te-IN" }));
  });
  it("binds text-only dispatch and forbids microphone publication", async () => {
    const value = await issueVoiceSession("en-IN", env, false, true);
    const jwt = await new TokenVerifier(
      env.LIVEKIT_API_KEY,
      env.LIVEKIT_API_SECRET,
    ).verify(value.token);
    expect(jwt.video?.canPublish).toBe(false);
    expect(jwt.video?.canPublishSources ?? []).toEqual([]);
    const agents = jwt.roomConfig?.agents;
    expect(agents).toBeTruthy();
  });
});

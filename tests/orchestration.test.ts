import { afterEach, describe, expect, it, vi } from "vitest";
import { parseUtterance, type ParseContext } from "../src/nlu/parser";
import { HybridResolver } from "../src/nlu/hybrid";
import { commandToParsed } from "../src/nlu/commandAdapter";
import { decimalPaise, validateCommand } from "../src/conversation/commands";
import { interpretTurn, validateInterpretRequest } from "../server/interpreter";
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
const completion = (name: string, args: unknown) =>
  new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              {
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    }),
  );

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

describe("optional model orchestration", () => {
  it("does not call the network without opt-in or for confirmation and unsafe syntax", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const disabled = new HybridResolver(() => false);
    await disabled.resolve("Anjali earned 500", ctx);
    const enabled = new HybridResolver(() => true);
    await enabled.resolve("yes", { ...ctx, hasDraft: true });
    await enabled.resolve("cancel", ctx);
    await enabled.resolve("Anjali earned -500", ctx);
    await enabled.resolve("Anjali did not receive 500", ctx);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses tool proposals but only an explicit local confirmation can save", async () => {
    const s = setup();
    const e = await s.ledger.addEmployer("Anjali");
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            operation: "prepare_entry",
            employerId: e.id,
            earned: "750",
            received: "125",
          }),
        ),
    );
    vi.stubGlobal("fetch", fetch);
    const ctl = new ConversationController({
      ledger: s.ledger,
      resolver: new HybridResolver(() => true),
      getLang: () => "en-IN",
      now: () => s.state.now,
    });
    expect(
      (await ctl.handle("Anjali settled part of today's wages")).phase,
    ).toBe("CONFIRMING");
    expect(await s.ledger.transactions()).toHaveLength(0);
    await ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(2);
    expect((await s.ledger.summary()).balancePaise).toBe(62500);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("falls back on a failed or malformed response and opens a short circuit", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ operation: "commit", confirmed: true })),
    );
    vi.stubGlobal("fetch", fetch);
    const observed = vi.fn(),
      resolver = new HybridResolver(() => true, observed);
    expect(await resolver.resolve("Anjali earned 750", ctx)).toMatchObject({
      earnedPaise: 75000,
    });
    await resolver.resolve("Anjali received 125", ctx);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(observed.mock.calls[0][0]).toMatchObject({
      engine: "local",
      outcome: "fallback",
    });
  });
  it("revoking consent during a model request discards the model proposal", async () => {
    let enabled = true;
    vi.stubGlobal("fetch", async () => {
      enabled = false;
      return new Response(
        JSON.stringify({ operation: "prepare_entry", earned: "999" }),
      );
    });
    const resolver = new HybridResolver(() => enabled);
    expect(await resolver.resolve("Anjali earned 750", ctx)).toMatchObject({
      earnedPaise: 75000,
    });
  });
  it("aborted interpretation cannot change or save a draft", async () => {
    const s = setup();
    await s.ledger.addEmployer("Anjali");
    const abort = new AbortController();
    vi.stubGlobal("fetch", async () => {
      abort.abort();
      return new Response(
        JSON.stringify({ operation: "prepare_entry", earned: "999" }),
      );
    });
    const ctl = new ConversationController({
      ledger: s.ledger,
      resolver: new HybridResolver(() => true),
      getLang: () => "en-IN",
    });
    expect((await ctl.handle("Anjali earned 750", abort.signal)).ignored).toBe(
      true,
    );
    expect(ctl.hasDraft()).toBe(false);
    expect(await s.ledger.transactions()).toHaveLength(0);
  });
  it("enforces a full-response model deadline", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream()));
    const resolver = new HybridResolver(() => true);
    const result = resolver.resolve("Anjali earned 750", ctx);
    await vi.advanceTimersByTimeAsync(4500);
    expect(await result).toMatchObject({ earnedPaise: 75000 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("server model adapter", () => {
  const request = () =>
    validateInterpretRequest({ text: "Anjali earned 500", context: ctx });
  const config = {
    key: "test-only",
    model: "tool-model",
    baseUrl: "https://model.example/v1/",
  };
  it("makes one bounded tool-selection request with only relevant context", async () => {
    const fetch = vi.fn(async () =>
      completion("prepare_entry", { employerId: "e", earned: "500" }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await interpretTurn(request(), config)).toEqual({
      operation: "prepare_entry",
      employerId: "e",
      earned: "500",
    });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://model.example/v1/chat/completions");
    const body = JSON.parse(init.body as string);
    expect(body.tool_choice).toBe("required");
    expect(body.tools.map((t: any) => t.function.name)).not.toContain("commit");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["commit", { earned: "500" }],
    ["prepare_entry", { earned: "500", approved: true }],
    ["prepare_entry", { earned: "500", employerId: "fake" }],
    ["prepare_entry", { earned: "500", date: "2027-01-01" }],
  ])("rejects invalid model output %s %j", async (name, args) => {
    vi.stubGlobal("fetch", async () => completion(name as string, args));
    await expect(interpretTurn(request(), config)).rejects.toThrow();
  });
  it("bounds context and strips arbitrary properties before disclosure", () => {
    expect(() =>
      validateInterpretRequest({
        text: "x",
        context: { ...ctx, employers: Array(101).fill(ctx.employers[0]) },
      }),
    ).toThrow();
    expect(
      validateInterpretRequest({
        text: "x",
        context: { ...ctx, transactions: ["private"] },
      }).context,
    ).not.toHaveProperty("transactions");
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
    expect(a.exp!).toBeGreaterThan(Math.floor(Date.now() / 1000) + 295);
    expect(a.exp!).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 300);
    expect(a.metadata).toBe(JSON.stringify({ lang: "te-IN" }));
  });
});

import "fake-indexeddb/auto";
import { describe, it, expect, vi, afterEach } from "vitest";
import { setup } from "./helpers";
import { parseUtterance } from "../src/nlu/parser";
import { IndexedDbRepository } from "../src/storage/repository";
import { LedgerService } from "../src/domain/ledgerService";
import { createVoiceKit } from "../src/ui/voice";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

afterEach(() => vi.unstubAllGlobals());
async function ready() {
  const s = setup();
  const employer = await s.ledger.addEmployer("Sharma");
  return { ...s, employer };
}
async function record(s: Awaited<ReturnType<typeof ready>>, amount: number) {
  await s.ctl.handle(`Sharma worked ${amount}`);
  await s.ctl.handle("yes");
}
describe("PR review regressions", () => {
  it("keeps comma separated number-word amounts in their clauses", () => {
    const ctx = { today: "2026-11-28", employers: [], hasDraft: false };
    expect(
      parseUtterance("Sharma worked a thousand, two hundred received", ctx),
    ).toMatchObject({
      earnedPaise: 100000,
      paidPaise: 20000,
      extraAmounts: false,
    });
    expect(parseUtterance("Sharma received 500, thanks", ctx)).toMatchObject({
      paidPaise: 50000,
    });
    expect(
      parseUtterance("Sharma worked one hundred and fifty", ctx).earnedPaise,
    ).toBe(15000);
  });
  it("asks explicitly for different same-day amounts and bare yes never chooses", async () => {
    const s = await ready();
    await record(s, 500);
    await s.ctl.handle("Sharma worked 600");
    expect((await s.ctl.handle("yes")).phase).toBe("CLARIFYING");
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(1);
    expect((await s.ctl.handle("another")).phase).toBe("CONFIRMING");
    expect(await s.ledger.transactions()).toHaveLength(1);
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(2);
  });
  it("keeps the duplicate question open for a negated or conflicting reply", async () => {
    const s = await ready();
    await record(s, 500);
    await s.ctl.handle("Sharma worked 500");
    await s.ctl.handle("yes");
    for (const answer of ["not the same", "another or same", "do not correct"]) {
      const reply = await s.ctl.handle(answer);
      expect(reply.phase).toBe("CLARIFYING");
      expect(reply.draft?.earnedPaise).toBe(50000);
      expect(await s.ledger.transactions()).toHaveLength(1);
    }
    expect((await s.ctl.handle("already recorded")).phase).toBe("IDLE");
    expect(await s.ledger.transactions()).toHaveLength(1);
  });
  it("does not allow skipping a different amount as already recorded", async () => {
    const s = await ready();
    await record(s, 500);
    await s.ctl.handle("Sharma worked 600");
    const question = await s.ctl.handle("yes");
    expect(question.say).not.toContain("same if already recorded");
    const reply = await s.ctl.handle("same");
    expect(reply.phase).toBe("CLARIFYING");
    expect(reply.draft?.earnedPaise).toBe(60000);
    expect(await s.ledger.transactions()).toHaveLength(1);
    expect((await s.ctl.handle("another")).phase).toBe("CONFIRMING");
    await s.ctl.handle("yes");
    expect((await s.ledger.summary()).earnedPaise).toBe(110000);
  });
  it("selects one of multiple records and reads old and new amounts before replacement", async () => {
    const s = await ready();
    await record(s, 500);
    await s.ledger.commit({
      commandId: "second",
      employerId: s.employer.id,
      date: "2026-11-28",
      earnedPaise: 70000,
    });
    await s.ctl.handle("Sharma worked 600");
    await s.ctl.handle("yes");
    expect((await s.ctl.handle("correct")).say).toContain("number");
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(2);
    const preview = await s.ctl.handle("two");
    expect(preview.phase).toBe("CONFIRMING");
    expect(preview.say).toContain("700");
    expect(preview.say).toContain("600");
    await s.ctl.handle("yes");
    const rows = await s.ledger.transactions();
    expect(rows.filter((r) => r.type === "REVERSAL")).toHaveLength(1);
    expect((await s.ledger.summary()).balancePaise).toBe(110000);
  });
  it("keeps a new payment when duplicate work is skipped", async () => {
    const s = await ready();
    await record(s, 500);
    await s.ctl.handle("Sharma worked 500, received 200");
    await s.ctl.handle("yes");
    const preview = await s.ctl.handle("same");
    expect(preview.draft?.earnedPaise).toBeUndefined();
    expect(preview.draft?.paidPaise).toBe(20000);
    await s.ctl.handle("yes");
    expect((await s.ledger.summary()).balancePaise).toBe(30000);
  });
  it.each(["Actually 600 or 700 or 800", "600 or 700 or 800"])(
    "invalidates old confirmation after %s",
    async (correction) => {
      const s = await ready();
      await s.ctl.handle("Sharma worked 500");
      expect((await s.ctl.handle(correction)).phase).toBe("CLARIFYING");
      await s.ctl.handle("yes");
      expect(await s.ledger.transactions()).toHaveLength(0);
      expect((await s.ctl.handle("Actually 600")).phase).toBe("CONFIRMING");
      await s.ctl.handle("yes");
      expect((await s.ledger.summary()).balancePaise).toBe(60000);
    },
  );
  it("removes a denied payment and confirms only the remaining work", async () => {
    const s = await ready();
    await s.ctl.handle("Sharma worked 500, received 200");
    const preview = await s.ctl.handle("I didn't receive 200");
    expect(preview.phase).toBe("CONFIRMING");
    expect(preview.draft?.earnedPaise).toBe(50000);
    expect(preview.draft?.paidPaise).toBeUndefined();
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toEqual([
      expect.objectContaining({ type: "WORK_LOGGED", amountPaise: 50000 }),
    ]);
    expect((await s.ledger.summary()).balancePaise).toBe(50000);
  });
  it("discards a denied payment-only draft before another yes", async () => {
    const s = await ready();
    await s.ctl.handle("Sharma received 200");
    const reply = await s.ctl.handle("I didn't receive 200");
    expect(reply.phase).toBe("IDLE");
    expect(reply.draft).toBeUndefined();
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(0);
  });
  it("asks for clarification when the denied amount differs from the draft", async () => {
    const s = await ready();
    await s.ctl.handle("Sharma worked 500, received 200");
    expect((await s.ctl.handle("I didn't receive 600")).phase).toBe("CLARIFYING");
    expect((await s.ctl.handle("yes")).phase).toBe("CLARIFYING");
    expect(await s.ledger.transactions()).toHaveLength(0);
  });
  it("does not resurrect a cleared employer without Web Locks", async () => {
    vi.stubGlobal("navigator", {});
    const a = new IndexedDbRepository(),
      b = new IndexedDbRepository();
    await a.clearAll();
    await a.saveEmployer({ id: "stale", name: "Sharma", aliases: [] });
    const ledger = new LedgerService(a);
    // A stale screen still has this id, but deletion has already won the database transaction.
    await b.clearAll();
    await expect(
      ledger.updateEmployerDetails("stale", "old screen", []),
    ).rejects.toThrow("Employer not found");
    expect(await a.listEmployers()).toEqual([]);
    await a.saveEmployer({ id: "race", name: "Sharma", aliases: [] });
    await Promise.all([
      ledger.updateEmployerDetails("race", "edit", []),
      b.clearAll(),
    ]);
    expect(await a.listEmployers()).toEqual([]);
  });
  it("gates all readback on opt-in and rechecks consent for every request", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const kit = createVoiceKit(true);
    expect(await kit.playback.speak("Sharma earned 500", "en-IN")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    store.set("sakshi.cloudReadback", "on");
    fetch.mockResolvedValue(new Response("{}", { status: 503 }));
    await expect(
      kit.playback.speak("Sharma earned 500", "en-IN"),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalled();
    fetch.mockClear();
    store.delete("sakshi.cloudReadback");
    expect(await kit.playback.speak("Sharma earned 600", "en-IN")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([404, 200])(
    "preserves the previous offline shell when JS returns HTML (%i)",
    async (status) => {
      const entries = new Map<string, Response>([
        ["/", new Response("old complete shell")],
      ]);
      const put = vi.fn(async (key: string, value: Response) => {
        entries.set(key, value);
      });
      const handlers: Record<string, Function> = {};
      runInNewContext(readFileSync("public/sw.js", "utf8"), {
        self: {
          addEventListener: (event: string, fn: Function) =>
            (handlers[event] = fn),
        },
        caches: { open: async () => ({ put }) },
        Response,
        fetch: async (url: string) =>
          url === "/"
            ? new Response('<script src="/assets/new.js"></script>', {
                headers: { "content-type": "text/html" },
              })
            : url.endsWith(".js")
              ? new Response("<html>missing</html>", {
                  status,
                  headers: { "content-type": "text/html" },
                })
              : new Response("asset", {
                  headers: {
                    "content-type": url.endsWith(".svg")
                      ? "image/svg+xml"
                      : "application/manifest+json",
                  },
                }),
      });
      let install!: Promise<unknown>;
      handlers.install({
        waitUntil: (promise: Promise<unknown>) => (install = promise),
      });
      await expect(install).rejects.toThrow("Invalid asset");
      expect(put).not.toHaveBeenCalled();
      expect(await entries.get("/")!.text()).toBe("old complete shell");
    },
  );
});

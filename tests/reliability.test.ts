import { describe, expect, it } from "vitest";
import { parseUtterance } from "../src/nlu/parser";
import {
  balanceText,
  buildStatement,
  statementToSpeech,
  statementToText,
} from "../src/domain/statement";
import { setup } from "./helpers";
import { SpeechEndpoint } from "../src/voice/endpoint";
import { VoiceGuard } from "../server/voiceGuard";

const context = {
  employers: [{ id: "e", name: "Sharma", aliases: [] }],
  today: "2026-11-28",
  hasDraft: false,
};

describe("safe spoken amounts", () => {
  it.each(["500 per day", "about 500", "$500", "10%", ".50"])(
    "does not reinterpret a rate, estimate or unsupported money form %s as total INR",
    (amount) => {
      expect(
        parseUtterance(`Sharma ji ${amount} ka kaam kiya`, context),
      ).toMatchObject({ invalidAmount: true });
    },
  );
  it.each([
    ["five hundred fifty", 550],
    ["five hundred and fifty", 550],
    ["two thousand five hundred", 2500],
    ["two thousand five hundred and fifty", 2550],
    ["twenty five", 25],
    ["one lakh twenty five thousand", 125000],
    ["1.5k", 1500],
    ["5,000", 5000],
    ["1,25,000", 125000],
    ["500.25", 500.25],
    ["paanch sau pachas", 550],
    ["do hazaar paanch sau", 2500],
    ["पाँच सौ पचास", 550],
    ["ఐదు వందల యాభై", 550],
    ["రెండు వేల ఐదు వందల యాభై", 2550],
  ])("consumes the complete amount %s", (amount, expected) => {
    expect(
      parseUtterance(`Sharma ji ${amount} ka kaam kiya`, context),
    ).toMatchObject({
      earnedPaise: Number(expected) * 100,
      extraAmounts: false,
    });
  });
  it.each([
    "-500",
    "−500",
    "minus five hundred",
    "five hundred half",
    "5,00",
    "500.123",
    "five zero zero",
    "90071992547409999",
  ])("refuses unsupported financial syntax %s", (amount) => {
    expect(
      parseUtterance(`Sharma ji ${amount} ka kaam kiya`, context),
    ).toMatchObject({ invalidAmount: true, intent: "CLARIFY" });
  });
  it("separates compound work and payment without punctuation", () => {
    expect(
      parseUtterance(
        "Sharma ji five hundred fifty ka kaam kiya two hundred mile",
        context,
      ),
    ).toMatchObject({
      earnedPaise: 55000,
      paidPaise: 20000,
      extraAmounts: false,
    });
  });
  it("keeps an and separating two monetary amounts", () => {
    expect(
      parseUtterance(
        "Sharma ji work five hundred rupees and two hundred received",
        context,
      ),
    ).toMatchObject({
      earnedPaise: 50000,
      paidPaise: 20000,
      extraAmounts: false,
    });
  });
  it("an invalid correction cannot be saved by a stale yes", async () => {
    const s = setup();
    await s.ledger.addEmployer("Sharma");
    await s.ctl.handle("Sharma ji 500 ka kaam kiya");
    expect((await s.ctl.handle("minus 600")).phase).toBe("CLARIFYING");
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("600");
    await s.ctl.handle("yes");
    expect((await s.ledger.transactions())[0].amountPaise).toBe(60000);
  });
  it("only short questions receive the fast endpoint", async () => {
    const s = setup();
    await s.ledger.addEmployer("Sharma");
    await s.ctl.handle("Sharma ji kaam kiya");
    expect(s.ctl.listeningMode()).toBe("long");
    await s.ctl.handle("500");
    expect(s.ctl.listeningMode()).toBe("long"); // still clarifying work versus payment
  });
  it("re-reads an expired confirmation instead of saving a stale draft", async () => {
    const s = setup();
    await s.ledger.addEmployer("Sharma");
    await s.ctl.handle("Sharma ji 500 ka kaam kiya");
    s.state.now = new Date(s.state.now.getTime() + 121000);
    expect((await s.ctl.handle("yes")).phase).toBe("CONFIRMING");
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(1);
  });
  it("reconstructs draft prompts after a language change without saving", async () => {
    const s = setup();
    await s.ledger.addEmployer("Sharma");
    await s.ctl.handle("Sharma ji 500 ka kaam kiya");
    s.state.lang = "hi-IN";
    expect(s.ctl.reviewCurrent()?.say).toContain("सही है");
    expect(await s.ledger.transactions()).toHaveLength(0);
  });
});

describe("statement consistency", () => {
  it("speech and sharing use the same period totals and opening balance", async () => {
    const s = setup(),
      employer = await s.ledger.addEmployer("Sharma");
    await s.ledger.commit({
      commandId: "old",
      employerId: employer.id,
      date: "2026-11-01",
      earnedPaise: 100000,
    });
    await s.ledger.commit({
      commandId: "new",
      employerId: employer.id,
      date: "2026-11-28",
      earnedPaise: 50000,
      paidPaise: 20000,
    });
    const statement = buildStatement({
      txs: await s.ledger.transactions(),
      employer,
      workerName: "Test",
      from: "2026-11-28",
      to: "2026-11-28",
      generatedOn: "2026-11-28",
    });
    expect(statement).toMatchObject({
      openingPaise: 100000,
      totalEarnedPaise: 50000,
      totalReceivedPaise: 20000,
      closingPaise: 130000,
    });
    for (const rendered of [
      statementToSpeech(statement),
      statementToText(statement),
    ]) {
      expect(rendered).toContain("Earned in this period: ₹500");
      expect(rendered).toContain("₹1,300 Pending");
      expect(rendered).toContain("Opening balance: ₹1,000");
    }
    expect(balanceText(-20000, "en-IN")).toBe("₹200 Advance");
  });
  it.each(["te-IN", "hi-IN"] as const)(
    "localizes exported statement labels in %s",
    async (lang) => {
      const s = setup(lang),
        employer = await s.ledger.addEmployer("Sharma");
      const statement = buildStatement({
        txs: [],
        employer,
        workerName: "Test",
        from: "2026-11-28",
        to: "2026-11-28",
        generatedOn: "2026-11-28",
        lang,
      });
      expect(statementToText(statement)).not.toContain("Opening balance");
      expect(statementToSpeech(statement)).not.toContain("Closing balance");
    },
  );
});

describe("domain write boundaries", () => {
  it.each(["2026-02-30", "not-a-date", "2026-11-29"])(
    "rejects invalid or future date %s before writing",
    async (date) => {
      const s = setup(),
        e = await s.ledger.addEmployer("Sharma");
      await expect(
        s.ledger.commit({
          commandId: "x",
          employerId: e.id,
          date,
          earnedPaise: 50000,
        }),
      ).rejects.toThrow();
      expect(await s.ledger.transactions()).toHaveLength(0);
    },
  );
  it("rejects missing employers and invalid correction references", async () => {
    const s = setup();
    await expect(
      s.ledger.commit({
        commandId: "x",
        employerId: "missing",
        date: "2026-11-28",
        earnedPaise: 50000,
      }),
    ).rejects.toThrow("Employer");
    await expect(
      s.ledger.adjust("x", "missing", 500, "missing", "2026-11-28"),
    ).rejects.toThrow();
  });
  it("rejects aggregate overflow without a partial write", async () => {
    const s = setup(),
      e = await s.ledger.addEmployer("Sharma");
    await s.ledger.commit({
      commandId: "a",
      employerId: e.id,
      date: "2026-11-28",
      earnedPaise: Number.MAX_SAFE_INTEGER,
    });
    await expect(
      s.ledger.commit({
        commandId: "b",
        employerId: e.id,
        date: "2026-11-28",
        earnedPaise: 1,
      }),
    ).rejects.toThrow("safe money");
    expect(await s.ledger.transactions()).toHaveLength(1);
  });
});

describe("conservative endpointing", () => {
  it("does not add disconnected noise bursts into a speech segment", () => {
    const endpoint = new SpeechEndpoint(0, 650);
    for (let t = 50; t < 7000; t += 50)
      endpoint.update(t % 200 === 0 ? 0.03 : 0, t);
    expect(endpoint.speaking).toBe(false);
    expect(endpoint.update(0, 7000)).toBe(true);
  });
  it("allows a recall pause on amount answers and ends a short answer faster", () => {
    const short = new SpeechEndpoint(0, 650),
      long = new SpeechEndpoint(0, 1600);
    for (let t = 50; t <= 500; t += 50) {
      short.update(0.04, t);
      long.update(0.04, t);
    }
    expect(short.update(0, 1200)).toBe(true);
    expect(long.update(0, 1200)).toBe(false);
    expect(long.update(0, 2100)).toBe(true);
  });
});

describe("voice budget circuit breaker", () => {
  it("bounds concurrent provider requests and releases a lease exactly once", () => {
    const guard = new VoiceGuard({
      perIpMinute: 40,
      globalMinute: 200,
      daily: 1000,
      concurrent: 1,
    });
    const first = guard.claim("a", 0);
    expect(first.status).toBe(200);
    expect(guard.claim("b", 0).status).toBe(503);
    first.release!();
    first.release!();
    expect(guard.claim("b", 0).status).toBe(200);
    expect(guard.claim("c", 0).status).toBe(503);
  });
  it("enforces daily limits across IPs and resets next UTC day", () => {
    const guard = new VoiceGuard({
      perIpMinute: 40,
      globalMinute: 200,
      daily: 2,
      concurrent: 8,
    });
    guard.claim("a", 0).release!();
    guard.claim("b", 0).release!();
    expect(guard.claim("c", 60000).status).toBe(429);
    expect(guard.claim("c", 86400000).status).toBe(200);
  });
});

import { describe, expect, it } from "vitest";
import { formatINR } from "../src/domain/money";
import { buildStatement, DISCLAIMER, statementToText } from "../src/domain/statement";
import { LedgerService } from "../src/domain/ledgerService";
import { MemoryRepository } from "../src/storage/repository";

function setup() {
  const repo = new MemoryRepository();
  let id = 0;
  const ledger = new LedgerService(repo, () => new Date("2026-11-28T10:00:00"), () => `id${++id}`);
  return { ledger, repo };
}

describe("ledger", () => {
  it("work + payment are separate entries; balance = earned - paid", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    const r = await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 50000, paidPaise: 20000 });
    expect(r.saved).toHaveLength(2);
    const s = await ledger.summary({ employerId: e.id });
    expect(s).toMatchObject({ balancePaise: 30000, kind: "OUTSTANDING" });
  });
  it("is idempotent per commandId (repeat confirmation)", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 50000 });
    const again = await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 50000 });
    expect(again.alreadySaved).toBe(true);
    expect((await ledger.transactions()).length).toBe(1);
  });
  it("overpayment is an ADVANCE, not negative pending", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 10000, paidPaise: 30000 });
    expect(await ledger.summary({ employerId: e.id })).toMatchObject({ kind: "ADVANCE", displayPaise: 20000 });
  });
  it("reversal preserves originals and cancels the effect", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 500000 });
    await ledger.reverse("c1:work", "r1");
    expect((await ledger.transactions()).length).toBe(2);
    expect((await ledger.summary({ employerId: e.id })).kind).toBe("SETTLED");
  });
  it("historical cutoff excludes later payments", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-20", earnedPaise: 50000 });
    await ledger.commit({ commandId: "c2", employerId: e.id, date: "2026-11-25", paidPaise: 50000 });
    expect((await ledger.summary({ employerId: e.id, to: "2026-11-22" })).balancePaise).toBe(50000);
    expect((await ledger.summary({ employerId: e.id })).balancePaise).toBe(0);
  });
  it("rejects non-integer / non-positive amounts", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await expect(ledger.commit({ commandId: "x", employerId: e.id, date: "2026-11-27", earnedPaise: 10.5 })).rejects.toThrow();
    await expect(ledger.commit({ commandId: "y", employerId: e.id, date: "2026-11-27", paidPaise: -5 })).rejects.toThrow();
  });
  it("statement has opening/closing balance, dates, totals and disclaimer", async () => {
    const { ledger } = setup();
    const e = await ledger.addEmployer("Sharma");
    await ledger.commit({ commandId: "c0", employerId: e.id, date: "2026-11-20", earnedPaise: 10000 });
    await ledger.commit({ commandId: "c1", employerId: e.id, date: "2026-11-27", earnedPaise: 50000, work: "Cleaning" });
    await ledger.commit({ commandId: "c2", employerId: e.id, date: "2026-11-28", paidPaise: 20000 });
    const s = buildStatement({ txs: await ledger.transactions(), employer: e, workerName: "Lakshmi", from: "2026-11-27", to: "2026-11-28", generatedOn: "2026-11-28" });
    expect(s.openingPaise).toBe(10000);
    expect(s.rows.map((r) => r.balancePaise)).toEqual([60000, 40000]);
    expect(s.closingPaise).toBe(40000);
    const text = statementToText(s);
    expect(text).toContain(DISCLAIMER);
    expect(text).toContain("2026-11-27 | Cleaning");
    expect(formatINR(1234500)).toBe("₹12,345");
  });
});

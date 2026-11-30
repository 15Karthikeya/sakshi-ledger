import { describe, expect, it } from "vitest";
import { setup } from "./helpers";

async function withSharma() {
  const s = setup();
  const e = await s.ledger.addEmployer("Sharma");
  return { ...s, e };
}
const pending = async (s: Awaited<ReturnType<typeof withSharma>>) => (await s.ledger.summary({ employerId: s.e.id })).balancePaise;

describe("conversation", () => {
  it("reviews a new employer and payment once, and creates neither on cancellation", async () => {
    const s = setup();
    const review = await s.ctl.handle("Rahul ji se 2000 mile");
    expect(review.phase).toBe("CONFIRMING");
    expect(await s.ledger.employers()).toHaveLength(0);
    await s.ctl.handle("cancel");
    expect(await s.ledger.employers()).toHaveLength(0);
    expect(await s.ledger.transactions()).toHaveLength(0);
  });

  it("does not interpret permission to add a person as financial approval", async () => {
    const s = setup();
    await s.ctl.handle("Rahul ji ke ghar 500 ka kaam kiya");
    await s.ctl.handle("yes, add the person");
    expect(await s.ledger.transactions()).toHaveLength(0);
    expect(await s.ledger.employers()).toHaveLength(0);
  });
  it("never saves without confirmation; saves after 'yes'", async () => {
    const s = await withSharma();
    const r = await s.ctl.handle("Aaj Sharma ji ke ghar 500 ka kaam kiya");
    expect(r.phase).toBe("CONFIRMING");
    expect((await s.ledger.transactions()).length).toBe(0);
    await s.ctl.handle("yes");
    expect(await pending(s)).toBe(50000);
  });
  it("work + payment together → two entries, pending 300", async () => {
    const s = await withSharma();
    const r = await s.ctl.handle("Aaj Sharma ji ke ghar 500 ka kaam kiya, 200 rupaye mile");
    expect(r.draft).toMatchObject({ earnedPaise: 50000, paidPaise: 20000, deltaPaise: 30000 });
    await s.ctl.handle("haan");
    expect((await s.ledger.transactions()).map((t) => t.type).sort()).toEqual(["PAYMENT_RECEIVED", "WORK_LOGGED"]);
    expect(await pending(s)).toBe(30000);
  });
  it("correct amount 5000 → 500: only the confirmed amount is saved", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma garu 5000 pani chesanu");
    const r = await s.ctl.handle("Kaadu, 500 pani chesanu");
    expect(r.phase).toBe("CONFIRMING");
    expect((await s.ledger.transactions()).length).toBe(0);
    await s.ctl.handle("avunu");
    const txs = await s.ledger.transactions();
    expect(txs).toHaveLength(1);
    expect(txs[0].amountPaise).toBe(50000);
  });
  it("correct employer and date; each correction re-asks", async () => {
    const s = await withSharma();
    const reddy = await s.ledger.addEmployer("Reddy");
    await s.ctl.handle("Sharma gari daggara 500 pani chesanu");
    let r = await s.ctl.handle("Kaadu, Reddy garu");
    expect(r.draft?.employerName).toBe("Reddy");
    expect(r.phase).toBe("CONFIRMING");
    r = await s.ctl.handle("Avunu, ninna");
    expect(r.phase).toBe("CONFIRMING"); // still not saved
    expect(r.draft?.date).toBe("2026-11-27");
    await s.ctl.handle("avunu");
    const [t] = await s.ledger.transactions();
    expect(t).toMatchObject({ employerId: reddy.id, effectiveDate: "2026-11-27" });
  });
  it("repeat confirmation does not duplicate", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji ke ghar 500 ka kaam kiya");
    await Promise.all([s.ctl.handle("yes"), s.ctl.handle("yes")]);
    await s.ctl.handle("yes");
    expect((await s.ledger.transactions()).length).toBe(1);
  });
  it("same-day identical payment asks before saving", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji se 200 mile"); await s.ctl.handle("yes");
    await s.ctl.handle("Sharma ji se 200 mile");
    const r = await s.ctl.handle("yes");
    expect(r.phase).toBe("CLARIFYING");
    expect((await s.ledger.transactions()).length).toBe(1);
    await s.ctl.handle("another payment");
    expect((await s.ledger.transactions()).length).toBe(1);
    await s.ctl.handle("yes");
    expect((await s.ledger.transactions()).length).toBe(2);
  });
  it("duplicate answered 'correct previous' reverses the old record atomically", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji se 200 mile"); await s.ctl.handle("yes");
    await s.ctl.handle("Sharma ji se 200 mile"); await s.ctl.handle("yes");
    await s.ctl.handle("correct previous record");
    expect(await s.ledger.transactions()).toHaveLength(1);
    await s.ctl.handle("yes");
    expect((await s.ledger.transactions()).map((t) => t.type).sort()).toEqual(["PAYMENT_RECEIVED", "PAYMENT_RECEIVED", "REVERSAL"]);
    expect(await pending(s)).toBe(-20000);
  });
  it("'I didn't receive ₹500' records nothing", async () => {
    const s = await withSharma();
    const r = await s.ctl.handle("I didn't receive ₹500");
    expect(r.draft).toBeUndefined();
    expect((await s.ledger.transactions()).length).toBe(0);
  });
  it("advance shows as ADVANCE in a balance answer", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji se 1000 mile"); await s.ctl.handle("yes");
    const r = await s.ctl.handle("Sharma ji ka kitna baaki hai?");
    expect(r.balances?.[0].kind).toBe("ADVANCE");
    expect(r.say).toContain("advance");
  });
  it("reviews a new employer with its entry once; ambiguous employers ask which", async () => {
    const s = setup();
    let r = await s.ctl.handle("Gupta ji ke ghar 300 ka kaam kiya");
    expect(r.say).toContain("Gupta"); expect(r.phase).toBe("CONFIRMING");
    expect(await s.ledger.employers()).toHaveLength(0);
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("yes");
    expect((await s.ledger.employers())[0].name).toBe("Gupta");
    expect(await s.ledger.transactions()).toMatchObject([{ amountPaise: 30000, type: "WORK_LOGGED" }]);
    await s.ledger.addEmployer("Sharma", "Banjara Hills"); await s.ledger.addEmployer("Sharma", "Madhapur");
    r = await s.ctl.handle("Sharma ji ke ghar 500 ka kaam kiya");
    expect(r.say).toContain("Banjara Hills");
    r = await s.ctl.handle("Madhapur");
    expect(r.draft?.employerName).toBe("Sharma — Madhapur");
  });
  it("asks whether an unlabelled amount was received or pending", async () => {
    const s = await withSharma();
    let r = await s.ctl.handle("Sharma ji 500");
    expect(r.say).toContain("pending");
    r = await s.ctl.handle("received");
    expect(r.draft?.paidPaise).toBe(50000);
  });
  it("cancel clears the draft; spoken text follows language", async () => {
    const s = await withSharma();
    s.state.lang = "te-IN";
    let r = await s.ctl.handle("Sharma gari intlo 500 pani chesanu, 200 icharu");
    expect(r.say).toContain("సరైనదేనా");
    r = await s.ctl.handle("cancel");
    expect(r.phase).toBe("IDLE");
    expect((await s.ledger.transactions()).length).toBe(0);
  });
  it("statement intent navigates; query mid-draft keeps the draft", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji ke ghar 500 ka kaam kiya");
    const r = await s.ctl.handle("statement");
    expect(r.navigate?.employerId).toBe(s.e.id);
    expect(r.phase).toBe("CONFIRMING");
    expect(r.localReviewId).toBeUndefined();
    const reviewed = await s.ctl.handle("yes");
    expect(reviewed.localReviewId).toEqual(expect.any(String));
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(1);
  });
  it("asks for a date when kal is ambiguous and re-asks for confirmation", async () => {
    const s = await withSharma();
    const draft = await s.ctl.handle("Kal Sharma ji 500 work");
    expect(draft.phase).toBe("CLARIFYING");
    const preview = await s.ctl.handle("yesterday");
    expect(preview).toMatchObject({ phase: "CONFIRMING", draft: { date: "2026-11-27" } });
    expect(await s.ledger.transactions()).toHaveLength(0);
    await s.ctl.handle("yes");
    expect((await s.ledger.transactions())[0].effectiveDate).toBe("2026-11-27");
  });

  it("reports the balance at yesterday's cutoff before today's payment", async () => {
    const s = await withSharma();
    await s.ctl.handle("Yesterday Sharma ji 500 work");
    await s.ctl.handle("yes");
    await s.ctl.handle("Today Sharma ji 200 received");
    await s.ctl.handle("yes");
    const historical = await s.ctl.handle("Sharma ji balance yesterday");
    const current = await s.ctl.handle("Sharma ji balance");
    expect(historical.balances?.[0].balancePaise).toBe(50000);
    expect(current.balances?.[0].balancePaise).toBe(30000);
  });

  it("requires a standalone confirmation and preserves a draft after extra correction amounts", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji 500 work");
    await s.ctl.handle("yes maybe");
    const result = await s.ctl.handle("500 or 600 or 700");
    expect(result.draft?.earnedPaise).toBe(50000);
    expect(await s.ledger.transactions()).toHaveLength(0);
  });

  it("does not reinterpret a negated payment when clarifying an amount", async () => {
    const s = await withSharma();
    await s.ctl.handle("Sharma ji 500");
    await s.ctl.handle("I didn't receive it");
    await s.ctl.handle("yes");
    expect(await s.ledger.transactions()).toHaveLength(0);
  });
});

it("a partial payment confirmation never calls the payment itself an advance", async () => {
  const s = await withSharma();
  await s.ctl.handle("Sharma earned 1000");
  await s.ctl.handle("yes");
  const review = await s.ctl.handle("Sharma received 500");
  expect(review.say).toContain("₹500 received");
  expect(review.say).not.toContain("advance");
  expect(await pending(s)).toBe(100000);
  await s.ctl.handle("yes");
  expect(await pending(s)).toBe(50000);
});

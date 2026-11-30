import { describe, expect, it, vi } from "vitest";
import { setup } from "./helpers";
import { NotebookGateway } from "../src/conversation/notebookGateway";

function conversation() {
  const app = setup();
  const gateway = new NotebookGateway(app.ctl, async () => undefined, vi.fn());
  const turn = (id: string, text: string, resume = false) => gateway.handle({ action: "turn", turnId: id, text, resume });
  const command = (turnId: string, value: object) => gateway.handle({ action: "command", turnId, callId: crypto.randomUUID(), command: value }) as Promise<any>;
  return { ...app, gateway, turn, command };
}

describe("native recovery and verified financial delivery", () => {
  it.each([undefined, false, true])("respects finalResponse=%s on a verified save", async (finalResponse) => {
    const a = conversation();
    await a.turn("earning", "I earned 8000 from Rahul");
    const prepared = await a.command("earning", { operation: "prepare_entry", employerName: "Rahul", earned: "8000" });
    expect(await a.ledger.employers()).toHaveLength(0);
    a.ctl.online.presentReview(prepared.reply.reviewId);
    await a.turn("permission", "yes");
    const saved = await a.command("permission", { operation: "respond_to_review", draftId: prepared.reply.draft.id,
      revision: prepared.reply.draft.version, reviewId: prepared.reply.reviewId, decision: "approve", evidence: "yes",
      ...(finalResponse === undefined ? {} : { finalResponse }) });
    expect(saved.delivery).toBe(finalResponse === true ? "terminal" : "continue");
    expect(await a.ledger.employers()).toHaveLength(1);
    expect((await a.ledger.transactions())[0]).toMatchObject({ amountPaise: 800000, type: "WORK_LOGGED" });
  });

  it("continues after saving when another intention from a different turn remains", async () => {
    const a = conversation();
    await a.turn("earlier", "I worked for Sita");
    await a.command("earlier", { operation: "prepare_entry", employerName: "Sita" });
    await a.turn("earning", "Also earned 8000 from Rahul");
    const prepared = await a.command("earning", { operation: "prepare_entry", employerName: "Rahul", earned: "8000", newTask: true });
    a.ctl.online.presentReview(prepared.reply.reviewId);
    await a.turn("permission", "yes");
    const saved = await a.command("permission", { operation: "respond_to_review", draftId: prepared.reply.draft.id,
      revision: prepared.reply.draft.version, reviewId: prepared.reply.reviewId, decision: "approve", evidence: "yes", finalResponse: true });
    expect(saved.reply.saved).toBe(true);
    expect(saved.delivery).toBe("continue");
    expect((await a.ctl.online.context()).tasks).toMatchObject([{ employerName: "Sita" }]);
    expect(await a.ledger.transactions()).toHaveLength(1);
  });

  it("keeps a presented review available after a delayed response-start checkpoint", async () => {
    const a = conversation();
    await a.turn("earning", "I earned 500 from Rahul");
    const prepared = await a.command("earning", { operation: "prepare_entry", employerName: "Rahul", earned: "500" });
    a.ctl.online.presentReview(prepared.reply.reviewId);
    a.ctl.online.started("earning", "late-native-response");
    expect(a.ctl.online.turns().at(-1)?.status).toBe("awaiting_authorization");
    expect(a.ctl.online.actions().canSave).toBe(true);
    a.ctl.online.interruptedReview("earning", "obsolete-response", prepared.reply.reviewId, prepared.reply.draft.version);
    expect(a.ctl.online.actions().canSave).toBe(true);
    a.ctl.online.interruptedReview("earning", "late-native-response", prepared.reply.reviewId, prepared.reply.draft.version);
    expect(a.ctl.online.actions().canSave).toBe(false);
  });

  it("returns from local fallback only after cooldown and completion of its draft", async () => {
    const a = conversation();
    await a.turn("limited", "Sharma ji ke ghar 500 ka kaam kiya");
    await a.gateway.handle({ action: "model_limited", turnId: "limited", retryAt: Date.now() - 1 });
    expect(a.gateway.usesLocalParser()).toBe(true);
    await a.turn("approval", "yes");
    expect(await a.ledger.transactions()).toHaveLength(1);
    const next: any = await a.turn("question", "What is pending from Sharma?");
    expect(a.gateway.usesLocalParser()).toBe(false);
    expect(next.generate).toBe(true);
  });
  it("keeps request receipts out of model snapshots", async () => {
    const a = conversation();
    await a.turn("one", "Tell me my balance");
    const result: any = await a.gateway.handle({ action: "context" });
    expect(result.context.requests).toBeUndefined();
    expect(result.context.conversationId).toBe(a.ctl.online.conversationId);
  });

  it("bounds automatic continuation and cancels it for a newer intention", async () => {
    const a = conversation();
    await a.turn("one", "Check my balance");
    a.ctl.online.failure("one", "capacity", Date.now() - 1);
    expect(a.ctl.online.claimRecovery("one")).toBe(true);
    expect(a.ctl.online.claimRecovery("one")).toBe(false);
    a.ctl.online.failure("one", "capacity", Date.now() - 1);
    expect(a.ctl.online.claimRecovery("one")).toBe(true);
    a.ctl.online.failure("one", "capacity", Date.now() - 1);
    expect(a.ctl.online.automaticRecovery()).toBeUndefined();
    await a.turn("two", "A different question");
    expect(a.ctl.online.claimRecovery("one")).toBe(false);
  });

  it("does not automatically retry oversized context or permanent failure", async () => {
    const a = conversation();
    await a.turn("one", "Keep the complete request");
    for (const reason of ["context", "permanent"] as const) {
      a.ctl.online.failure("one", reason);
      expect(a.ctl.online.automaticRecovery()).toBeUndefined();
    }
  });

  it("reviews and atomically saves earnings and payments on different dates", async () => {
    const a = conversation();
    await a.turn("work", "Worked yesterday for 500 and received 200 today");
    const prepared = await a.command("work", { operation: "prepare_entry", employerName: "Ramesh",
      earned: "500", received: "200", earnedDate: "2026-11-27", receivedDate: "2026-11-28" });
    expect(prepared.reply.say).toContain("2026-11-27");
    expect(prepared.reply.say).toContain("2026-11-28");
    a.ctl.online.presentReview(prepared.reply.reviewId);
    await a.turn("approval", "Yes, save it");
    const result = await a.command("approval", { operation: "respond_to_review", draftId: prepared.reply.draft.id,
      revision: prepared.reply.draft.version, reviewId: prepared.reply.reviewId, evidence: "Yes, save it", decision: "approve", finalResponse: true });
    expect(result.delivery).toBe("terminal");
    const records = await a.ledger.transactions();
    expect(records.find(row => row.type === "WORK_LOGGED")?.effectiveDate).toBe("2026-11-27");
    expect(records.find(row => row.type === "PAYMENT_RECEIVED")?.effectiveDate).toBe("2026-11-28");
  });

  it("calculates daily-rate totals in the financial tool and preserves another draft", async () => {
    const a = conversation();
    await a.turn("one", "Three days at 500.25 for Ramesh and another job for Sita");
    const first = await a.command("one", { operation: "prepare_entry", employerName: "Ramesh", dailyRate: "500.25", workDays: 3, deferReview: true });
    expect(first.reply.draft.earnedPaise).toBe(150075);
    await a.command("one", { operation: "prepare_entry", employerName: "Sita", earned: "400", newTask: true, deferReview: true });
    expect((await a.ctl.online.context()).tasks).toHaveLength(2);
    expect(await a.ledger.transactions()).toHaveLength(0);
  });

  it("resolves an ambiguous work date with an explicit earning date", async () => {
    const a = conversation();
    await a.turn("work", "I earned 500 from Sharma kal");
    const draft = await a.command("work", { operation: "prepare_entry", employerName: "Sharma",
      earned: "500", uncertainty: "date" });
    expect(draft.reply.missing).toContain("date");
    await a.turn("clarify", "The work was yesterday");
    const revised = await a.command("clarify", { operation: "revise_entry", draftId: draft.reply.draft.id,
      revision: draft.reply.draft.version, earnedDate: "2026-11-27" });
    expect(revised.reply.missing).not.toContain("date");
    expect(revised.reply.reviewId).toBeTruthy();
  });

  it("never claims a cloud retry after the local parser takes over", async () => {
    const a = conversation();
    await a.ledger.addEmployer("Sharma");
    await a.turn("work", "I earned 500 from Sharma");
    expect(await a.gateway.handle({ action: "model_limited", turnId: "work" }))
      .toMatchObject({ handled: true });
    await a.gateway.handle({ action: "failure", turnId: "work", reason: "rate_limit", retryAt: Date.now() - 1 });
    expect(a.ctl.online.claimRecovery("work")).toBe(false);
    expect(await a.ledger.transactions()).toHaveLength(0);
  });

  it("keeps different same-day payments distinct, while exact repeats need clarification", async () => {
    const a = conversation();
    const employer = await a.ledger.addEmployer("Ramesh");
    await a.ledger.commit({ commandId: "existing", employerId: employer.id, date: "2026-11-28", paidPaise: 10000 });
    await a.turn("one", "Another payment of 200");
    const distinct = await a.command("one", { operation: "prepare_entry", employerId: employer.id, received: "200" });
    expect(distinct.reply.reviewId).toBeTruthy();
    await a.turn("two", "Another employer payment");
    const repeated = await a.command("two", { operation: "prepare_entry", employerId: employer.id, received: "100", newTask: true });
    expect(repeated.reply.reviewId).toBeUndefined();
    expect(repeated.reply.missing).toContain("duplicate_decision");
  });

  it("refreshes authorization on recovery and refuses to recreate a known operation", async () => {
    const a = conversation();
    await a.turn("one", "Earned 500 for Ramesh");
    const prepared = await a.command("one", { operation: "prepare_entry", employerName: "Ramesh", earned: "500" });
    a.ctl.online.failure("one", "timeout", Date.now() - 1);
    await a.turn("one", "Earned 500 for Ramesh", true);
    const result = await a.command("one", { operation: "prepare_entry", employerName: "Ramesh", earned: "500", newTask: true });
    expect(result.error).toBe(true);
    expect(a.ctl.online.reviewView()?.canRespond).not.toBe(true);
    expect((await a.ctl.online.context()).draft?.id).toBe(prepared.reply.draft.id);
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
});

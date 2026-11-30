import { describe, it, expect, vi } from "vitest";
import { setup } from "./helpers";
import { NotebookGateway } from "../src/conversation/notebookGateway";
const make = () => {
  const app = setup();
  const replies: any[] = [];
  const gateway = new NotebookGateway(
    app.ctl,
    async (r) => {
      replies.push(r);
    },
    vi.fn(),
  );
  return { ...app, gateway, replies };
};
const turn = (g: NotebookGateway, text: string, turnId = "t1") =>
  g.handle({ action: "turn", turnId, text });
const command = (
  g: NotebookGateway,
  value: any,
  callId = "c1",
  turnId = "t1",
) => g.handle({ action: "command", turnId, callId, command: value });
// Online interpretation is supplied by the native model. These tests exercise
// typed proposals and actual user-turn provenance without executing a model.
async function review(a: ReturnType<typeof make>, turnId = "t1") {
  const draft = a.replies.at(-1).draft;
  const result = await command(a.gateway, { operation: "review_entry", draftId: draft.id, revision: draft.version }, crypto.randomUUID(), turnId) as any;
  a.ctl.online.presentReview(result.reply.reviewId);
  return result;
}
async function authorize(a: ReturnType<typeof make>, text = "yes", turnId = "approve") {
  const offered = a.replies.at(-1);
  await turn(a.gateway, text, turnId);
  return command(a.gateway, { operation: "respond_to_review", draftId: offered.draft.id,
    revision: offered.draft.version, reviewId: offered.reviewId, evidence: text, decision: "approve" }, crypto.randomUUID(), turnId) as Promise<any>;
}
describe("native notebook tool integration", () => {
  it("transport dry run: earned preview/save, payment preview/save and verified balance", async () => {
    const a = make();
    await turn(a.gateway, "Rahul, 800 earned yesterday", "work");
    const work: any = await command(a.gateway, { operation: "prepare_entry", employerName: "Rahul", earned: "800", date: "2026-11-27" }, "work-call", "work");
    a.ctl.online.presentReview(work.reply.reviewId);
    const saveWork: any = await authorize(a, "yes", "work-approval");
    expect(saveWork.reply.balances[0].balancePaise).toBe(80000);
    await turn(a.gateway, "Received 300 from Rahul", "payment");
    const payment: any = await command(a.gateway, { operation: "prepare_entry", employerName: "Rahul", received: "300" }, "payment-call", "payment");
    a.ctl.online.presentReview(payment.reply.reviewId);
    await turn(a.gateway, "yes", "payment-approval");
    const approval = { operation: "respond_to_review", draftId: payment.reply.draft.id, revision: payment.reply.draft.revision,
      reviewId: payment.reply.reviewId, evidence: "yes", decision: "approve", finalResponse: true };
    const saved: any = await command(a.gateway, approval, "save-call", "payment-approval");
    expect(saved.delivery).toBe("terminal");
    expect(saved.reply.balances[0].balancePaise).toBe(50000);
    expect(saved.reply.say).toContain("500");
    expect(await command(a.gateway, approval, "save-call", "payment-approval")).toEqual(saved);
    expect(await a.ledger.transactions()).toHaveLength(2);
    await turn(a.gateway, "How much does Rahul owe me?", "query");
    const query: any = await command(a.gateway, { operation: "query_balance", employerName: "Rahul", finalResponse: true }, "query-call", "query");
    expect(query.reply.queryResult.rows[0].valuePaise).toBe(50000);
    expect(query.delivery).toBe("terminal");
    expect(a.ctl.online.currentReply()?.draft).toBeUndefined();
  });

  it("transport dry run: rejected fields retain facts and allow correction in the same turn", async () => {
    const a = make();
    await turn(a.gateway, "Rahul earned 800 yesterday");
    await command(a.gateway, { operation: "prepare_entry", employerName: "Rahul", earned: "800", date: "2026-11-27" });
    const original = a.ctl.online.currentReply()!.draft!;
    const rejected: any = await command(a.gateway, { operation: "revise_entry", draftId: original.id,
      revision: original.version, earned: "800", amount: "800" }, "bad-fields");
    expect(rejected).toMatchObject({ error: true, code: "invalid_command", reason: "Conflicting amounts" });
    expect(rejected.draft).toMatchObject({ id: original.id, revision: original.version, earnedPaise: 80000, date: "2026-11-27" });
    expect(a.ctl.online.actions().canSave).toBe(false);
    expect(await command(a.gateway, { operation: "revise_entry", draftId: original.id, revision: original.version, earned: "800" }, "corrected"))
      .toMatchObject({ reply: { draft: { id: original.id, status: "review" } } });
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("keeps a rate-limited voice entry and its confirmation in the local pipeline", async () => {
    const a = make();
    await a.ledger.addEmployer("Sharma");
    await turn(a.gateway, "I earned 500 from Sharma");
    const fallback = { action: "model_limited", turnId: "t1" };
    expect(await a.gateway.handle(fallback)).toMatchObject({ generate: false, localSay: expect.any(String) });
    expect(a.replies.at(-1)).toMatchObject({ phase: "CONFIRMING", draft: { date: a.ledger.today() } });
    expect(await a.gateway.handle(fallback)).toEqual({ generate: false, handled: true });
    expect(await a.ledger.transactions()).toHaveLength(0);
    await a.gateway.handle({ action: "turn", turnId: "too-early", text: "yes", heardReviewId: null });
    expect(await a.ledger.transactions()).toHaveLength(0);
    expect(a.replies.at(-1)).toMatchObject({ phase: "CONFIRMING" });
    await turn(a.gateway, "yes", "t2");
    await turn(a.gateway, "yes", "t2");
    expect(await a.ledger.transactions()).toMatchObject([{ amountPaise: 50000, effectiveDate: a.ledger.today() }]);
  });

  it.each([
    ["How much is pending from Sharma?", null],
    ["How much is pending from Sharma?", undefined],
    ["statement", null],
  ])("requires a new review after the intervening request %s (playback %s)", async (text, playback) => {
    const a = make();
    await a.ledger.addEmployer("Sharma");
    await turn(a.gateway, "I earned 500 from Sharma");
    await a.gateway.handle({ action: "model_limited", turnId: "t1" });
    const oldReview = a.replies.at(-1).localReviewId;
    expect(oldReview).toEqual(expect.any(String));
    expect(await a.gateway.handle({ action: "turn", turnId: "intervening", text, heardReviewId: oldReview }))
      .toMatchObject({ generate: false, localReviewId: undefined });

    const answer = (id: string, heardReviewId: string | null | undefined) =>
      a.gateway.handle({ action: "turn", turnId: id, text: "Yes.", heardReviewId });
    await answer("after-query", playback);
    expect(await a.ledger.transactions()).toHaveLength(0);
    expect(a.replies.at(-1)).toMatchObject({ phase: "CONFIRMING", draft: { earnedPaise: 50000 } });
    expect(a.replies.at(-1).localReviewId).not.toBe(oldReview);

    await answer("stale-playback", oldReview);
    expect(await a.ledger.transactions()).toHaveLength(0);
    const freshReview = a.replies.at(-1).localReviewId;
    expect(freshReview).toEqual(expect.any(String));
    await answer("approval", freshReview);
    await answer("approval", freshReview);
    expect(await a.ledger.transactions()).toMatchObject([{ amountPaise: 50000 }]);
  });

  it("uses one local financial review and creates the employer only with the approved entry", async () => {
    const a = make();
    await turn(a.gateway, "I earned 500 from Sharma");
    await a.gateway.handle({ action: "model_limited", turnId: "t1" });
    expect(a.replies.at(-1)).toMatchObject({ phase: "CONFIRMING", localReviewId: expect.any(String),
      draft: { employerName: "Sharma", earnedPaise: 50000 } });
    const financialReview = a.replies.at(-1).localReviewId;
    expect(await a.ledger.employers()).toHaveLength(0);
    expect(await a.ledger.transactions()).toHaveLength(0);
    await a.gateway.handle({ action: "turn", turnId: "save", text: "yes", heardReviewId: financialReview });
    expect(await a.ledger.transactions()).toMatchObject([{ amountPaise: 50000 }]);
    expect(await a.ledger.employers()).toMatchObject([{ name: "Sharma" }]);
  });

  it("does not reinterpret an approval after the cloud ledger write", async () => {
    const a = make();
    await turn(a.gateway, "I earned 500 from Sharma");
    await command(a.gateway, { operation: "prepare_entry", employerName: "Sharma", earned: "500" });
    await review(a);
    await authorize(a, "yes", "t2");
    expect(await a.gateway.handle({ action: "model_limited", turnId: "t2" })).toEqual({ generate: false, handled: true });
    expect(await a.ledger.transactions()).toHaveLength(1);
    expect(a.ctl.online.recoveryAction(true)).toBeUndefined();
  });
  it("honors a standalone yes when the model is rate-limited on a presented cloud review", async () => {
    const a = make();
    await turn(a.gateway, "I earned 500 from Sharma");
    await command(a.gateway, { operation: "prepare_entry", employerName: "Sharma", earned: "500" });
    await review(a);
    await turn(a.gateway, "Yes.", "t2");
    await a.gateway.handle({ action: "model_limited", turnId: "t2" });
    expect(await a.ledger.transactions()).toHaveLength(1);
    expect(a.replies.at(-1)?.saved).toHaveLength(1);
  });
  it("prepares without writing and saves only a later user's scoped approval", async () => {
    const a = make();
    await turn(a.gateway, "I earned 500.25 at Nirmala's");
    await command(a.gateway, {
      operation: "prepare_entry",
      employerName: "Nirmala",
      earned: "500.25",
    });
    expect(await a.ledger.transactions()).toHaveLength(0);
    expect(a.replies.at(-1)).toMatchObject({
      phase: "CONFIRMING",
      draft: { date: a.ledger.today() },
    });
    await review(a);
    const saved = await authorize(a, "yes", "t2");
    expect(saved.reply.saved).toBe(true);
    expect((await a.ledger.transactions())[0]).toMatchObject({
      amountPaise: 50025,
      effectiveDate: a.ledger.today(),
    });
    await turn(a.gateway, "yes", "t2");
    expect(await a.ledger.transactions()).toHaveLength(1);
  });
  it("rejects invented approval fields, raw text and save operations", async () => {
    const a = make();
    await turn(a.gateway, "work 500");
    for (const value of [
      { operation: "commit", earned: "500" },
      { operation: "prepare_entry", earned: "500", confirmed: true },
    ])
      expect(await command(a.gateway, value)).toMatchObject({ error: true, code: "invalid_command" });
    await expect(
      a.gateway.handle({
        action: "command",
        turnId: "t1",
        callId: "x",
        text: "yes",
        command: { operation: "prepare_entry", earned: "500" },
      }),
    ).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("carries contextual query state and calculates payments in requested interval", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Sharma");
    await a.ledger.commit({
      commandId: "work",
      employerId: e.id,
      date: "2026-11-20",
      earnedPaise: 100000,
    });
    await a.ledger.commit({
      commandId: "pay",
      employerId: e.id,
      date: "2026-11-28",
      paidPaise: 25000,
    });
    await turn(a.gateway, "How much did he give me last five days?");
    await command(a.gateway, {
      operation: "query_balance",
      employerId: e.id,
      metric: "received",
      from: "2026-11-24",
      to: "2026-11-28",
    });
    expect(a.replies.at(-1).say).toContain("250");
    const context: any = await a.gateway.handle({ action: "context" });
    expect(context.context.query.metric).toBe("received");
    expect(context.context.query.employerIds).toEqual([e.id]);
    expect(context.context).not.toHaveProperty("transactions");
  });
  it("fills missing fields and corrects a pending draft through typed tools", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Anjali");
    await turn(a.gateway, "I worked for Anjali");
    await command(a.gateway, { operation: "prepare_entry", employerId: e.id });
    await turn(a.gateway, "make it 600 actually", "t2");
    await command(
      a.gateway,
      { operation: "revise_entry", draftId: a.replies.at(-1).draft.id, revision: a.replies.at(-1).draft.version, earned: "600" },
      "c2",
      "t2",
    );
    expect(a.replies.at(-1).draft.earnedPaise).toBe(60000);
    await review(a, "t2");
    await authorize(a, "yes", "t3");
    expect((await a.ledger.transactions())[0].amountPaise).toBe(60000);
  });
  it("rejects stale turns, replay conflicts and callbacks after disconnect", async () => {
    const a = make();
    await turn(a.gateway, "work 500");
    await turn(a.gateway, "actually 600", "t2");
    expect(await command(a.gateway, { operation: "prepare_entry", earned: "500" }))
      .toMatchObject({ error: true, code: "stale_tool_call" });
    await expect(turn(a.gateway, "other", "t2")).rejects.toThrow("Conflicting");
    a.gateway.close();
    await expect(turn(a.gateway, "yes", "t3")).rejects.toThrow();
  });
  it("deduplicates the same proposal and rejects conflicting call IDs", async () => {
    const a = make();
    await turn(a.gateway, "work for Anjali 500");
    const v = {
      operation: "prepare_entry",
      employerName: "Anjali",
      earned: "500",
    };
    await Promise.all([command(a.gateway, v), command(a.gateway, v)]);
    expect(a.replies).toHaveLength(1);
    expect(await command(a.gateway, { ...v, earned: "600" }))
      .toMatchObject({ error: true, code: "conflicting_tool_call" });
  });
  it("asks about unknown employers and never fabricates a saved balance", async () => {
    const a = make();
    await turn(a.gateway, "how much does Vikram owe?");
    const result: any = await command(a.gateway, {
      operation: "query_balance", employerName: "Vikram",
    });
    expect(result.error).toBe(true);
    expect(result.code).toBe("proposal_rejected");
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("invalidates approval on a malformed financial revision", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Anjali");
    await turn(a.gateway, "work 500");
    await command(a.gateway, {
      operation: "prepare_entry",
      employerId: e.id,
      earned: "500",
    });
    await review(a);
    expect(await command(a.gateway, { operation: "revise_entry", amount: "NaN" }, "bad"))
      .toMatchObject({ error: true, code: "invalid_command" });
    await turn(a.gateway, "yes", "t2");
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it.each(["te-IN", "hi-IN", "en-IN"] as const)(
    "uses the same financial executor in %s",
    async (lang) => {
      const a = make();
      a.state.lang = lang;
      const e = await a.ledger.addEmployer("Sharma");
      await turn(a.gateway, "work 500");
      await command(a.gateway, {
        operation: "prepare_entry",
        employerId: e.id,
        earned: "500",
      });
      await review(a);
      await authorize(a, lang === "te-IN" ? "????? ????? ??????" : lang === "hi-IN" ? "??? ???? ?? ??" : "please save that");
      expect((await a.ledger.transactions())[0].amountPaise).toBe(50000);
    },
  );
});

describe("bounded notebook disclosure", () => {
  it("searches and pages large employer lists instead of disabling voice", async () => {
    const a = make();
    for (let n = 0; n < 75; n++) await a.ledger.addEmployer(`Employer ${n}`);
    const first: any = await a.gateway.handle({ action: "context" });
    expect(first.context.employers).toHaveLength(20);
    expect(first.context.nextOffset).toBe(20);
    expect(first.context.employerCount).toBe(75);
    const search: any = await a.gateway.handle({
      action: "context",
      search: "Employer 74",
    });
    expect(search.context.employers[0].name).toBe("Employer 74");
    await expect(
      a.gateway.handle({ action: "context", limit: 100000 }),
    ).rejects.toThrow();
  });
  it("returns save outcome without disclosing saved transaction rows", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Anjali");
    await turn(a.gateway, "I worked 500");
    await command(a.gateway, {
      operation: "prepare_entry",
      employerId: e.id,
      earned: "500",
    });
    await review(a);
    const saved: any = await authorize(a, "yes", "t2");
    expect(saved.reply.saved).toBe(true);
    expect(saved.reply.savedCount).toBe(1);
    expect(saved.reply).not.toHaveProperty("transactions");
    expect(Array.isArray(saved.reply.saved)).toBe(false);
  });
});

it.each(["Sharma earned about 500", "Sharma did not receive 500"])(
  "passes ambiguous or negated wording to the model without automatic writes: %s",
  async (text) => {
    const a = make();
    await a.ledger.addEmployer("Sharma");
    const result: any = await turn(a.gateway, text);
    expect(result.consumed).toBe(false); // The model, not a keyword parser, interprets it.
    expect(await a.ledger.transactions()).toHaveLength(0);
  },
);

describe("main financial safeguards through native tools", () => {
  it("removes a denied payment from a model-proposed combined entry", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Sharma");
    await turn(a.gateway, "work 500, received 200");
    await command(a.gateway, {
      operation: "prepare_entry",
      employerId: e.id,
      earned: "500",
      received: "200",
    });
    const denied: any = await turn(a.gateway, "I didn't receive 200", "t2");
    expect(denied.consumed).toBe(false);
    const draft = a.replies.at(-1).draft;
    await command(a.gateway, { operation: "revise_entry", draftId: draft.id, revision: draft.version, clear: ["received"] }, "clear", "t2");
    expect(a.replies.at(-1).draft.paidPaise).toBeUndefined();
    await review(a, "t2");
    await authorize(a, "yes", "t3");
    expect(await a.ledger.transactions()).toEqual([
      expect.objectContaining({ type: "WORK_LOGGED", amountPaise: 50000 }),
    ]);
  });
  it("keeps a matching work entry pending until an explicit duplicate decision", async () => {
    const a = make();
    const e = await a.ledger.addEmployer("Sharma");
    await a.ledger.commit({
      commandId: "prior",
      employerId: e.id,
      date: "2026-11-28",
      earnedPaise: 50000,
    });
    await turn(a.gateway, "work 500");
    await command(a.gateway, {
      operation: "prepare_entry",
      employerId: e.id,
      earned: "500",
    });
    const blocked: any = await review(a);
    expect(blocked.reply.reviewId).toBeUndefined();
    await turn(a.gateway, "same", "t3");
    expect(a.replies.at(-1).phase).toBe("CLARIFYING");
    expect(await a.ledger.transactions()).toHaveLength(1);
    await turn(a.gateway, "another", "t4");
    const draft = a.replies.at(-1).draft;
    await command(a.gateway, { operation: "revise_entry", draftId: draft.id, revision: draft.version, duplicateDecision: "another" }, "another", "t4");
    await review(a, "t4");
    await authorize(a, "yes", "t5");
    expect((await a.ledger.summary()).earnedPaise).toBe(100000);
  });
});


it("revises one new-employer draft to yesterday and keeps it through a greeting", async () => {
  const a = make();
  a.state.now = new Date("2026-11-30T10:00:00");
  await turn(a.gateway, "Work for a new test employer today, 800 rupees", "first");
  const first = await command(a.gateway, { operation: "prepare_entry", employerName: "Test employer",
    earned: "800", work: "plumbing", date: "2026-11-30" }, "prepare", "first") as any;
  const draft = first.reply.draft;
  await turn(a.gateway, "New employer; change the date to yesterday", "correct");
  const changed = await command(a.gateway, { operation: "revise_entry", draftId: draft.id,
    revision: draft.revision, date: "2026-11-29" }, "revise", "correct") as any;
  expect(changed.reply.draft.id).toBe(draft.id);
  expect(changed.reply.draft.date).toBe("2026-11-29");
  const greeting = await turn(a.gateway, "Hello", "greeting") as any;
  expect(greeting.generate).toBe(true);
  expect(greeting.context.draft.id).toBe(draft.id);
  expect(greeting.context.tasks).toHaveLength(0); // The active draft is already projected above.
  expect(await a.ledger.transactions()).toHaveLength(0);
});


it("draft identity recovery: unclassified value becomes the same review, then work and payment save exactly once", async () => {
  const a = make();
  await turn(a.gateway, "Unclassified value", "initial");
  const initial: any = await command(a.gateway, { operation: "prepare_entry", employerName: "Regression employer", amount: "800" }, "initial", "initial");
  const draft = initial.reply.draft;
  expect(draft.revision).toBe(1);
  expect(draft).not.toHaveProperty("version");
  await turn(a.gateway, "That was earned work", "resolve");
  const snapshot: any = await a.gateway.handle({ action: "context" });
  expect(snapshot.context.draft).toMatchObject({ id: draft.id, revision: 1, unclassifiedPaise: 80000 });
  expect(snapshot.context.tasks).toHaveLength(0);
  const missing: any = await command(a.gateway, { operation: "revise_entry", draftId: draft.id, earned: "800" }, "missing", "resolve");
  expect(missing.error).toBe(true);
  expect(missing.recovery.draft).toMatchObject({ id: draft.id, revision: 1, unclassifiedPaise: 80000 });
  const wrong: any = await command(a.gateway, { operation: "review_entry", target: "active", draftId: "incorrect" }, "wrong", "resolve");
  expect(wrong.error).toBe(true);
  const complete: any = await command(a.gateway, { operation: "revise_entry", target: "active", earned: "800" }, "correct", "resolve");
  expect(complete.reply.draft).toMatchObject({ id: draft.id, revision: 2, status: "review", earnedPaise: 80000 });
  expect(complete.reply.draft.unclassifiedPaise).toBeUndefined();
  const staleArgs = { operation: "review_entry", target: "active", revision: 1 };
  const stale: any = await command(a.gateway, staleArgs, "stale", "resolve");
  expect(stale.error).toBe(true);
  expect(stale.recovery.draft).toMatchObject({ id: draft.id, revision: 2 });
  expect(await command(a.gateway, staleArgs, "stale-repeat", "resolve")).toEqual(stale);
  const reviewed: any = await command(a.gateway, { operation: "review_entry", target: "active" }, "review", "resolve");
  a.ctl.online.presentReview(reviewed.reply.reviewId);
  await authorize(a, "yes", "save-work");
  await turn(a.gateway, "Payment received", "payment");
  const payment: any = await command(a.gateway, { operation: "prepare_entry", employerName: "Regression employer", received: "300" }, "payment", "payment");
  a.ctl.online.presentReview(payment.reply.reviewId);
  const saved = await authorize(a, "yes", "save-payment");
  expect(saved.reply.balances[0].balancePaise).toBe(50000);
  expect(await a.ledger.transactions()).toHaveLength(2);
});

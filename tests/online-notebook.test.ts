import { describe, expect, it, vi } from "vitest";
import { setup } from "./helpers";
import { NotebookGateway } from "../src/conversation/notebookGateway";

function online() {
  const app = setup();
  const state = app.ctl.online;
  const run = (operation: Parameters<typeof state.execute>[0], turn = "t1") => state.execute(operation, turn);
  const draft = () => state.view()!;
  const review = async (turn = "t1") => {
    const result = await run({ operation: "review_entry", draftId: draft().id, revision: draft().version }, turn);
    state.presentReview(result.reviewId!); // Simulate the user seeing the complete financial review.
    return result;
  };
  return { ...app, notebook: state, run, draft, review };
}

describe("LLM proposals and device-owned conversational state", () => {
  it("never parses or consumes online user language", async () => {
    const a = setup();
    const resolve = vi.spyOn((a.ctl as any).d.resolver, "resolve");
    const g = new NotebookGateway(a.ctl, async () => {}, () => {});
    for (const [n, text] of ["yes", "pending undi", "haan kal Ramesh se mila", "నిన్న పని చేశాను"].entries()) {
      expect(await g.handle({ action: "turn", turnId: `t${n}`, text })).toMatchObject({ consumed: false });
    }
    expect(resolve).not.toHaveBeenCalled();
    expect(await a.ledger.transactions()).toEqual([]);
  });
  it("updates all supplied facts on the same incomplete draft without no-op revisions", async () => {
    const a = online();
    a.notebook.beginTurn("t1", "I worked for 500 today");
    await a.run({ operation: "prepare_entry", earned: "500" });
    const original = a.draft();
    a.notebook.beginTurn("t2", "Actually Ramesh yesterday, 900");
    await a.run({ operation: "revise_entry", draftId: original.id, revision: original.version,
      employerName: "Ramesh", earned: "900", date: "2026-11-27" }, "t2");
    expect(a.draft()).toMatchObject({ id: original.id, version: 2, earnedPaise: 90000, employerName: "Ramesh", date: "2026-11-27" });
    await a.run({ operation: "revise_entry", draftId: original.id, revision: 2, earned: "900" }, "t2");
    expect(a.draft().version).toBe(2);
    expect((await a.notebook.context()).tasks).toHaveLength(1);
    expect(await a.ledger.employers()).toHaveLength(0); // Not created before authorization.
  });
  it("requires a real later turn, exact entire evidence and unchanged revision to authorize", async () => {
    const a = online();
    a.notebook.beginTurn("t1", "Ramesh work 500.25");
    await a.run({ operation: "prepare_entry", employerName: "Ramesh", earned: "500.25" });
    const offered = await a.review();
    const approval = { operation: "respond_to_review" as const, draftId: a.draft().id, revision: a.draft().version,
      reviewId: offered.reviewId, decision: "approve" as const, evidence: "Ramesh work 500.25" };
    await expect(a.run(approval)).rejects.toThrow();
    a.notebook.beginTurn("t2", "yes but change it to 900");
    await expect(a.run({ ...approval, evidence: "yes" }, "t2")).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(0);
    await a.run({ operation: "revise_entry", draftId: a.draft().id, revision: a.draft().version, earned: "900" }, "t2");
    await expect(a.run({ ...approval, evidence: "yes but change it to 900" }, "t2")).rejects.toThrow();
    const fresh = await a.review("t2");
    a.notebook.beginTurn("t3", "avunu save cheyyi");
    await a.run({ ...approval, revision: a.draft().version, reviewId: fresh.reviewId, evidence: "avunu save cheyyi" }, "t3");
    expect((await a.ledger.transactions())[0].amountPaise).toBe(90000);
    await expect(a.run({ ...approval, revision: a.draft().version, reviewId: fresh.reviewId, evidence: "avunu save cheyyi" }, "t3")).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(1);
  });
  it("does not reuse approval after an intervening query or changed ledger", async () => {
    const a = online(); const e = await a.ledger.addEmployer("Ramesh");
    a.notebook.beginTurn("t1", "work 500");
    await a.run({ operation: "prepare_entry", employerId: e.id, earned: "500" });
    const offered = await a.review();
    a.notebook.beginTurn("t2", "how much does he owe me?");
    await a.run({ operation: "query_balance", employerId: e.id }, "t2");
    a.notebook.beginTurn("t3", "yes");
    await expect(a.run({ operation: "respond_to_review", draftId: a.draft().id, revision: a.draft().version,
      reviewId: offered.reviewId, evidence: "yes", decision: "approve" }, "t3")).rejects.toThrow();
    await a.review("t3");
    await a.ledger.commit({ commandId: "other-tab", employerId: e.id, date: "2026-11-28", paidPaise: 10000 });
    await expect(a.notebook.confirmFromUI(a.draft().id!, a.draft().version)).rejects.toThrow("ledger changed");
    expect(await a.ledger.transactions()).toHaveLength(1);
  });
  it("rejects work superseded while repository reads are pending", async () => {
    const a = online();
    a.notebook.beginTurn("t1", "work 500");
    let release!: () => void;
    const original = a.ledger.employers.bind(a.ledger);
    vi.spyOn(a.ledger, "employers").mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { release = resolve; }); return original();
    });
    const pending = a.run({ operation: "prepare_entry", earned: "500" });
    await Promise.resolve();
    a.notebook.beginTurn("t2", "never mind"); release();
    await expect(pending).rejects.toThrow("Obsolete");
    expect(a.notebook.view()).toBeUndefined();
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("suspends unrelated drafts, cancels and resumes by stable identity", async () => {
    const a = online();
    a.notebook.beginTurn("t1", "Ramesh 500");
    await a.run({ operation: "prepare_entry", employerName: "Ramesh", earned: "500" });
    const first = a.draft();
    a.notebook.beginTurn("t2", "another job for Sita 600");
    await expect(a.run({ operation: "prepare_entry", employerName: "Ramesh", earned: "500" }, "t2")).rejects.toThrow("unfinished draft");
    await a.run({ operation: "prepare_entry", newTask: true, employerName: "Sita", earned: "600" }, "t2");
    expect(a.draft().id).not.toBe(first.id);
    await a.run({ operation: "cancel_entry", draftId: a.draft().id, revision: a.draft().version }, "t2");
    await a.run({ operation: "resume_entry", draftId: first.id, revision: first.version }, "t2");
    expect(a.draft()).toMatchObject({ id: first.id, earnedPaise: 50000 });
  });
  it("keeps twenty user turns independently of the visible UI and transport", async () => {
    const a = online();
    for (let n = 0; n < 24; n++) {
      a.notebook.beginTurn(`t${n}`, `message ${n}`);
      a.notebook.remember({ id: `a${n}`, turnId: `t${n}`, role: "assistant", text: `answer ${n}`, interrupted: n === 23 });
    }
    const rows: ReturnType<typeof a.notebook.history>["messages"] = [];
    let offset: number | undefined = 0;
    do { const page = a.notebook.history(offset); rows.push(...page.messages); offset = page.nextOffset; } while (offset !== undefined);
    expect(rows.filter(m => m.role === "user")).toHaveLength(20);
    expect(rows[0].text).toBe("message 4");
    expect(rows.at(-1)?.interrupted).toBe(true);
    const id = (await a.notebook.context()).conversationId;
    a.notebook.invalidate();
    expect((await a.notebook.context()).conversationId).toBe(id);
  });
  it("keeps corrections and reversals append-only", async () => {
    const a = online(); const e = await a.ledger.addEmployer("Ramesh");
    await a.ledger.commit({ commandId: "original", employerId: e.id, date: "2026-11-28", earnedPaise: 50000 });
    const original = (await a.ledger.transactions())[0];
    a.notebook.beginTurn("t1", "correct that to 600");
    await a.run({ operation: "prepare_entry", employerId: e.id, earned: "600", recordId: original.id });
    await a.review(); await a.notebook.confirmFromUI(a.draft().id!, a.draft().version);
    expect(await a.ledger.transactions()).toHaveLength(3);
    expect((await a.ledger.summary()).earnedPaise).toBe(60000);
    const replacement = (await a.ledger.transactions()).find(t => t.type === "WORK_LOGGED" && t.id !== original.id)!;
    a.notebook.beginTurn("t2", "reverse that replacement");
    await a.run({ operation: "reverse_entry", recordId: replacement.id }, "t2");
    await a.review("t2"); await a.notebook.confirmFromUI(a.draft().id!, a.draft().version);
    expect((await a.ledger.summary()).earnedPaise).toBe(0);
    expect(await a.ledger.transactions()).toHaveLength(4);
  });
});

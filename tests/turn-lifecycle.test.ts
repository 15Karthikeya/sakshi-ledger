import { describe, expect, it, vi } from "vitest";
import { setup } from "./helpers";
import { NotebookGateway } from "../src/conversation/notebookGateway";
import { RuntimeReadback } from "../src/voice/readback";

function app() {
  const a = setup(), state = a.ctl.online;
  const run = (command: Parameters<typeof state.execute>[0], turn = "t1") => state.execute(command, turn);
  async function prepare() {
    state.beginTurn("t1", "Ramesh work 500");
    return run({ operation: "prepare_entry", employerName: "Ramesh", earned: "500", reviewWhenReady: true });
  }
  return { ...a, clock: a.state, state, run, prepare };
}

describe("native response receipts and financial review lifecycle", () => {
  it.each(["Yeah, that's correct.", "Yes."])("saves once when the model repeats review after %s", async text => {
    const a = app(), offer = await a.prepare(), d = a.state.view()!;
    a.state.started("t1", "speech");
    a.state.spokenReview("t1", "speech", offer.reviewId!, d.version);
    a.state.beginTurn("approval", text);
    const saved = await a.run({ operation: "review_entry", target: "active" }, "approval");
    expect(saved.saved).toBeTruthy();
    expect(await a.ledger.transactions()).toHaveLength(1);
    a.state.beginTurn("repeat", "Yes.");
    await expect(a.run({ operation: "review_entry", target: "active" }, "repeat")).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(1);
  });

  it.each(["Yes, but make it 800", "Is that correct?", "Yeah, that's not correct."])("does not save a repeated review for %s", async text => {
    const a = app(), offer = await a.prepare();
    a.state.presentReview(offer.reviewId!);
    a.state.beginTurn("correction", text);
    await a.run({ operation: "review_entry", target: "active" }, "correction");
    expect(await a.ledger.transactions()).toHaveLength(0);
  });

  it("prepares and reviews in one tool call without authorizing an unseen review", async () => {
    const a = app(), offer = await a.prepare(), d = a.state.view()!;
    expect(a.state.reviewView()).toMatchObject({ status: "prepared", canSave: false });
    await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow("Review");
    a.state.started("t1", "speech-1");
    a.state.completed("t1", "speech-1", "interrupted", [{ id: "fragment", role: "assistant", text: offer.say }]);
    a.state.beginTurn("t2", "yes");
    await expect(a.run({ operation: "respond_to_review", draftId: d.id, revision: d.version,
      reviewId: offer.reviewId, decision: "approve", evidence: "yes" }, "t2")).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("accepts a complete communicated review and invalidates the visible Save state on a query", async () => {
    const a = app(), offer = await a.prepare();
    a.state.started("t1", "speech-1");
    a.state.completed("t1", "speech-1", "completed", [{ id: "answer", role: "assistant", text: offer.say }]);
    expect(a.state.reviewView()?.canSave).toBe(false); // Generated text is not playback evidence.
    a.state.spokenReview("t1", "speech-1", offer.reviewId!, a.state.view()!.version);
    expect(a.state.currentReply()?.review).toMatchObject({ canSave: true, status: "awaiting_authorization" });
    a.state.beginTurn("t2", "what is my balance?");
    await a.run({ operation: "query_balance" }, "t2");
    expect(a.state.currentReply()?.review?.canSave).not.toBe(true);
    const d = a.state.view()!;
    await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow();
    expect(await a.ledger.transactions()).toHaveLength(0);
  });
  it("does not treat a paraphrased partial readout as communication of all financial facts", async () => {
    const a = app(); await a.prepare();
    a.state.started("t1", "speech");
    a.state.completed("t1", "speech", "completed", [{ id: "partial", role: "assistant", text: "Ramesh. Save?" }]);
    expect(a.state.reviewView()?.canSave).toBe(false);
  });
  it("reserves a presented review for the next actual response without exposing UI Save", async () => {
    const a = app(), offer = await a.prepare(), d = a.state.view()!;
    a.state.presentReview(offer.reviewId!, d.version);
    expect(a.state.actions().canSave).toBe(true);
    a.state.beginInput();
    expect(a.state.actions()).toMatchObject({ canSave: false, canCancel: false, canReview: false });
    a.state.beginTurn("t2", "actually 700");
    expect(a.state.reviewView()).toMatchObject({ canSave: false, canRespond: true });
    await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow();
    await a.run({ operation: "revise_entry", draftId: d.id, revision: d.version, earned: "700" }, "t2");
    expect(a.state.view()).toMatchObject({ id: d.id, version: d.version + 1, earnedPaise: 70000, status: "review" });
    expect(a.state.reviewView()).toMatchObject({ canSave: false, canRespond: false, status: "prepared" });
    a.state.presentReview(a.state.reviewView()!.id, d.version); // Stale revision cannot present the correction.
    expect(a.state.reviewView()?.canSave).toBe(false);
  });
  it("suppresses transaction controls for queries and removes a cancelled draft card", async () => {
    const a = app(), offer = await a.prepare();
    a.state.presentReview(offer.reviewId!);
    a.state.beginTurn("t2", "balance");
    await a.run({ operation: "query_balance" }, "t2");
    expect(a.state.currentReply()?.draft).toBeUndefined();
    expect(a.state.actions()).toMatchObject({ canSave: false, canCancel: false, canReview: false });
    const d = a.state.view()!;
    a.state.beginTurn("t3", "cancel that entry");
    await a.run({ operation: "cancel_entry", draftId: d.id, revision: d.version }, "t3");
    expect(a.state.view()?.status).toBe("cancelled");
    expect(a.state.currentReply()?.draft).toBeUndefined();
  });
  it("does not offer continuation when the interrupted review was already visible", async () => {
    const a = app(), offer = await a.prepare();
    a.state.started("t1", "speech"); a.state.presentReview(offer.reviewId!);
    a.state.completed("t1", "speech", "interrupted", []);
    expect(a.state.recoveryAction(true)).toBeUndefined();
    expect(a.state.actions().canSave).toBe(true);
  });
  it("restores actions after a native false interruption without clearing pending typed corrections", async () => {
    const a = app(), offer = await a.prepare();
    a.state.started("t1", "speech"); a.state.presentReview(offer.reviewId!);
    a.state.beginInput("voice");
    expect(a.state.actions().canSave).toBe(false);
    a.state.releaseVoiceInput("old-turn", "speech");
    expect(a.state.actions().canSave).toBe(false);
    a.state.releaseVoiceInput("t1", "speech");
    expect(a.state.actions().canSave).toBe(true);
    a.state.beginInput("text");
    a.state.releaseVoiceInput("t1", "speech");
    expect(a.state.actions().canSave).toBe(false);
  });
  it("expires a presented review and rejects stale UI authorization", async () => {
    const a = app(), offer = await a.prepare();
    a.state.presentReview(offer.reviewId!);
    {
      a.clock.now = new Date(a.clock.now.getTime() + 121000);
      a.state.expireReviews();
      expect(a.state.reviewView()).toMatchObject({ status: "expired", canSave: false });
      const d = a.state.view()!;
      await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow();
    }
  });
  it("recovers an acknowledged request after disconnect using its original identity", async () => {
    const a = app(), g = new NotebookGateway(a.ctl, async () => {}, () => {});
    a.state.submit("input", "balance");
    await g.handle({ action: "turn", turnId: "input", text: "balance" });
    await g.handle({ action: "response_started", turnId: "input", responseId: "speech" });
    expect(a.state.turns()[0].status).toBe("processing");
    g.close();
    expect(a.state.recovery()).toMatchObject({ id: "input", text: "balance", status: "interrupted" });
    const fresh = new NotebookGateway(a.ctl, async () => {}, () => {});
    expect(await fresh.handle({ action: "turn", turnId: "input", text: "balance", resume: true })).toMatchObject({ generate: true });
    expect(a.state.history().messages.filter(m => m.role === "user")).toHaveLength(1);
  });
  it("does not regenerate an already completed request on explicit continuation", async () => {
    const a = app(); a.state.beginTurn("input", "balance");
    a.state.started("input", "speech"); a.state.completed("input", "speech", "completed", []);
    const g = new NotebookGateway(a.ctl, async () => {}, () => {});
    expect(await g.handle({ action: "turn", turnId: "input", text: "balance", resume: true })).toMatchObject({ generate: false });
  });
  it("deduplicates admission before response completion without launching another generation", async () => {
    const a = app(), g = new NotebookGateway(a.ctl, async () => {}, () => {});
    expect(await g.handle({ action: "turn", turnId: "input", text: "balance" })).toMatchObject({ generate: true });
    expect(await g.handle({ action: "turn", turnId: "input", text: "balance" })).toMatchObject({ generate: false });
    expect(a.state.turns()).toHaveLength(1);
  });
  it("reconciles a persisted write whose acknowledgement was lost before any retry", async () => {
    const a = app(), offer = await a.prepare(), d = a.state.view()!;
    a.state.presentReview(offer.reviewId!);
    const commit = a.ledger.commit.bind(a.ledger);
    vi.spyOn(a.ledger, "commit").mockImplementationOnce(async command => { await commit(command); throw new Error("ack lost"); });
    await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow("ack lost");
    expect(a.state.view()?.status).toBe("uncertain");
    expect(await a.state.admission("t1", "Ramesh work 500", true)).toBe(false);
    expect(a.state.view()?.status).toBe("saved");
    expect(a.state.recovery()).toBeUndefined();
    expect(await a.ledger.transactions()).toHaveLength(1);
    await expect(a.state.confirmFromUI(d.id!, d.version)).rejects.toThrow();
  });
  it("keeps a committed financial request completed even if its spoken acknowledgement fails", async () => {
    const a = app(), offer = await a.prepare(), d = a.state.view()!;
    a.state.started("t1", "speech"); a.state.presentReview(offer.reviewId!);
    await a.state.confirmFromUI(d.id!, d.version);
    a.state.completed("t1", "speech", "failed", []);
    expect(a.state.turns()[0].status).toBe("completed");
    expect(await a.ledger.transactions()).toHaveLength(1);
  });
  it("orders late assistant memory by originating turn and marks superseded output interrupted", () => {
    const a = app();
    a.state.beginTurn("t1", "first", 999999); a.state.started("t1", "s1");
    a.state.beginTurn("t2", "second", 1); a.state.started("t2", "s2");
    a.state.completed("t2", "s2", "completed", [{ id: "a2", role: "assistant", text: "second answer" }]);
    a.state.completed("t1", "s1", "completed", [{ id: "a1", role: "assistant", text: "obsolete answer" }]);
    expect(a.state.history().messages.map(m => m.id)).toEqual(["t1", "a1", "t2", "a2"]);
    expect(a.state.history().messages[1].interrupted).toBe(true);
    expect(a.state.turns()[1].status).toBe("completed");
  });
  it("ignores the completion of an older response attempt for the same resumed turn", () => {
    const a = app(); a.state.beginTurn("t1", "balance"); a.state.started("t1", "old");
    a.state.disconnected(); a.state.beginTurn("t1", "balance", undefined, true); a.state.started("t1", "new");
    a.state.completed("t1", "old", "completed", [{ id: "old", role: "assistant", text: "stale" }]);
    expect(a.state.turns()[0]).toMatchObject({ status: "processing", responseId: "new" });
    expect(a.state.history().messages).toHaveLength(1);
  });
  it("projects the original correction record with its exact amount, date, type and employer", async () => {
    const a = app(), e = await a.ledger.addEmployer("Ramesh");
    const result = await a.ledger.commit({ commandId: "original", employerId: e.id, date: "2026-11-28", earnedPaise: 50000 });
    a.state.beginTurn("t1", "correct to 700");
    await a.run({ operation: "prepare_entry", recordId: result.saved[0].id, earned: "700", reviewWhenReady: true });
    expect(a.state.view()).toMatchObject({ operation: "correction", earnedPaise: 70000,
      original: { id: result.saved[0].id, amountPaise: 50000, date: "2026-11-28", type: "WORK_LOGGED", employerName: "Ramesh" } });
    expect(await a.ledger.transactions()).toHaveLength(1);
  });
  it("reports unavailable cloud readback without constructing a session", () => {
    let available = false;
    const speech = new RuntimeReadback(() => available);
    expect(speech.isAvailable()).toBe(false);
    available = true; expect(speech.isAvailable()).toBe(true);
  });
});

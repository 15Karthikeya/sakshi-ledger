import type { ConversationController, Reply } from "./controller";
import { NotebookError } from "./notebookState";
import { validateCommand } from "./commands";
import { isStandaloneApproval } from "../nlu/text";

type LocalReply = { generate: false; handled?: true; localSay?: string; localReviewId?: string };
import type { TurnReceipt } from "./lifecycle";

/** Keep UI version internal; model commands consistently use revision. */
function modelDraft(draft: Reply["draft"]) {
  if (!draft) return undefined;
  const { version, ...facts } = draft;
  return { ...facts, revision: version };
}

/** Model disclosure is independent of UI receipts and the full notebook memory. */
function modelContext(context: Awaited<ReturnType<ConversationController["online"]["context"]>>, taskOffset = 0) {
  const { requests: _requests, employers, ...facts } = context;
  const tasks = facts.tasks.filter(task => task.id !== facts.draft?.id)
    .sort((a, b) => Number(b.originTurnId === facts.draft?.originTurnId) - Number(a.originTurnId === facts.draft?.originTurnId));
  return { ...facts, draft: modelDraft(facts.draft), taskCount: tasks.length,
    nextTaskOffset: taskOffset + 6 < tasks.length ? taskOffset + 6 : undefined,
    tasks: tasks.slice(taskOffset, taskOffset + 6).map(({ id, originTurnId, revision, status, employerName }) => ({ id, originTurnId, revision, status, employerName })),
    employers: employers.map(({ id, name, aliases }) => ({ id, name, aliases: aliases.slice(0, 3) })) };
}

/** Capability-scoped bridge to the device's one financial executor.
 * SDK user turns and model tool proposals use different message types. A model
 * command cannot manufacture a confirmation by supplying raw text or intent.
 */
export class NotebookGateway {
  private closed = false;
  private turn?: string;
  private generation = 0;
  private local = false;
  private modelRetryAt = 0;
  private localReplies = new Map<string, { text: string; result: Promise<LocalReply> }>();
  private cancellation = new AbortController();
  private rejected = new Map<string, unknown>();
  private calls = new Map<
    string,
    { digest: string; result: Promise<unknown> }
  >();
  private turns = new Map<string, { text: string; result: Promise<{ consumed: boolean; generate: boolean; context?: unknown }> }>();
  constructor(
    private controller: ConversationController,
    private replied: (reply: Reply, local?: boolean) => Promise<void>,
    private heard: (id: string, text: string) => void,
    private rateLimited: () => void = () => {},
    private modeChanged: (local: boolean) => void = () => {},
  ) {}
  private setLocal(local: boolean) {
    this.local = local;
    this.modeChanged(local);
  }
  usesLocalParser() { return this.local; }
  invalidate() {
    this.generation++;
    this.cancellation.abort();
    this.cancellation = new AbortController();
    this.turn = undefined;
    this.controller.online.invalidate();
  }
  close() {
    this.closed = true;
    this.cancellation.abort();
    this.controller.online.disconnected();
    this.generation++;
    this.turn = undefined;
  }
  async handle(value: unknown) {
    if (
      this.closed ||
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    )
      throw new Error("Notebook request denied");
    const v = value as Record<string, unknown>;
    const allowed: Record<string, string[]> = {
      context: ["action", "offset", "limit", "search", "task_offset"],
      history: ["action", "offset"],
      response_started: ["action", "turnId", "responseId"],
      input_released: ["action", "turnId", "responseId"],
      response_completed: ["action", "turnId", "responseId", "status", "items", "reviewPresentation"],
      invalidate: ["action"],
      turn: ["action", "turnId", "text", "createdAt", "resume", "heardReviewId"],
      model_limited: ["action", "turnId", "retryAt"],
      command: ["action", "turnId", "callId", "command"],
      failure: ["action", "turnId", "reason", "retryAt"],
    };
    const keys = allowed[String(v.action)];
    if (!keys || Object.keys(v).some((k) => !keys.includes(k)))
      throw new Error("Invalid notebook request");
    if (v.createdAt !== undefined && (typeof v.createdAt !== "number" || !Number.isFinite(v.createdAt) || v.createdAt <= 0))
      throw new Error("Invalid conversation timestamp");
    if (v.action === "invalidate") { this.invalidate(); return { accepted: true }; }
    if (v.action === "failure") {
      const reasons: NonNullable<TurnReceipt["failure"]>[] = ["timeout", "rate_limit", "capacity", "context", "network", "permanent"];
      if (typeof v.turnId !== "string" || !reasons.includes(v.reason as NonNullable<TurnReceipt["failure"]>) ||
          (v.retryAt !== undefined && (typeof v.retryAt !== "number" || !Number.isFinite(v.retryAt) || v.retryAt < 0))) throw new Error("Invalid recovery state");
      return this.controller.online.failure(v.turnId, v.reason as NonNullable<TurnReceipt["failure"]>, v.retryAt as number | undefined);
    }
    if (v.action === "history") {
      const offset = v.offset ?? 0;
      if (!Number.isSafeInteger(offset) || (offset as number) < 0) throw new Error("Invalid memory page");
      return this.controller.online.history(offset as number);
    }
    if (v.action === "response_started" || v.action === "response_completed" || v.action === "input_released") {
      if (typeof v.turnId !== "string" || typeof v.responseId !== "string" || !v.turnId.length || !v.responseId.length || v.turnId.length > 100 || v.responseId.length > 100)
        throw new Error("Invalid native response identity");
      if (v.action === "input_released") this.controller.online.releaseVoiceInput(v.turnId, v.responseId);
      else if (v.action === "response_started") this.controller.online.started(v.turnId, v.responseId);
      else {
        if (!["completed", "interrupted", "failed"].includes(String(v.status)) || !Array.isArray(v.items) || v.items.length > 16)
          throw new Error("Invalid native response receipt");
        const items = v.items.map((item: unknown) => {
          if (!item || typeof item !== "object" || !("id" in item) || !("text" in item) || typeof item.id !== "string" || typeof item.text !== "string" || item.id.length > 100 || item.text.length > 2000)
            throw new Error("Invalid response item");
          return { id: item.id, role: "assistant" as const, text: item.text };
        });
        const status = v.status;
        if (status !== "completed" && status !== "interrupted" && status !== "failed") throw new Error("Invalid response outcome");
        let presentation: { id: string; revision: number; played: boolean } | undefined;
        if (v.reviewPresentation !== undefined) {
          const p = v.reviewPresentation;
          if (!p || typeof p !== "object" || !("id" in p) || !("revision" in p) || !("played" in p) ||
              typeof p.id !== "string" || !p.id.length || p.id.length > 100 || typeof p.revision !== "number" || !Number.isSafeInteger(p.revision) || p.revision < 1 || typeof p.played !== "boolean")
            throw new Error("Invalid review presentation");
          presentation = { id: p.id, revision: p.revision, played: p.played };
        }
        this.controller.online.completed(v.turnId, v.responseId, status, items);
        if (status === "completed" && presentation?.played)
          this.controller.online.spokenReview(v.turnId, v.responseId, presentation.id, presentation.revision);
        else if (status === "interrupted" && presentation)
          this.controller.online.interruptedReview(v.turnId, v.responseId, presentation.id, presentation.revision);
      }
      return { accepted: true };
    }
    if (v.action === "context") {
      const taskOffset = v.task_offset ?? 0;
      if (!Number.isSafeInteger(taskOffset) || (taskOffset as number) < 0 || (taskOffset as number) > 100000) throw new Error("Invalid task page");
      const context = modelContext(await this.controller.online.context(), taskOffset as number);
      const offset = v.offset ?? 0,
        limit = v.limit ?? 20,
        search = v.search ?? "";
      if (
        !Number.isSafeInteger(offset) ||
        (offset as number) < 0 ||
        !Number.isSafeInteger(limit) ||
        (limit as number) < 1 ||
        (limit as number) > 50 ||
        typeof search !== "string" ||
        search.length > 100
      )
        throw new Error("Invalid context page");
      const matches = context.employers.filter(
        (e) =>
          !search ||
          [e.name, ...e.aliases].some((name) =>
            name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
          ),
      );
      const page: typeof context.employers = [];
      for (const employer of matches.slice(
        offset as number,
        (offset as number) + (limit as number),
      )) {
        const projected = {
          ...employer,
          aliases: employer.aliases.slice(0, 3),
        };
        const candidate = {
          context: { ...context, employers: [...page, projected] },
        };
        if (
          new TextEncoder().encode(JSON.stringify(candidate)).byteLength > 13000
        )
          break;
        page.push(projected);
      }
      return {
        context: {
          ...context,
          employers: page,
          employerCount: context.employers.length,
          matchingCount: matches.length,
          nextOffset:
            (offset as number) + page.length < matches.length
              ? (offset as number) + page.length
              : undefined,
        },
      };
    }
    if (typeof v.turnId !== "string" || !/^[\w-]{1,100}$/.test(v.turnId))
      throw new Error("Invalid turn");
    if (v.action === "model_limited") {
      if (v.turnId !== this.turn) return { generate: false };
      if (v.retryAt !== undefined && (typeof v.retryAt !== "number" || !Number.isFinite(v.retryAt) || v.retryAt < 0))
        throw new Error("Invalid model cooldown");
      this.modelRetryAt = Math.max(this.modelRetryAt, typeof v.retryAt === "number" ? v.retryAt : Date.now() + 60000);
      if (this.local) return { generate: false, handled: true };
      const turn = this.turns.get(v.turnId);
      if (!turn) return { generate: false };
      const generation = this.generation;
      const wasApproval = this.controller.online.currentReply()?.review !== undefined;
      this.cancellation.abort();
      const state = await this.controller.online.context();
      if (this.closed || generation !== this.generation) return { generate: false };
      const receipt = this.controller.online.turns().find(receipt => receipt.id === v.turnId);
      if (receipt?.status === "completed" && receipt.draftId && !receipt.committing)
        return { generate: false, handled: true };
      const review = state.offeredReview;
      if (receipt && !receipt.committing && review && isStandaloneApproval(turn.text)) {
        try {
          const reply = await this.controller.online.execute({
            operation: "respond_to_review", draftId: review.draftId, revision: review.revision,
            reviewId: review.id, decision: "approve", evidence: turn.text,
          }, v.turnId);
          if (this.closed || generation !== this.generation) return { generate: false };
          this.setLocal(state.tasks.length === 1 && !this.controller.hasDraft());
          if (this.local) this.cancellation = new AbortController();
          await this.replied(reply, this.local);
          return { generate: false, handled: true, localSay: reply.say };
        } catch {
          this.rateLimited();
          return { generate: false, blocked: true };
        }
      }
      if (!receipt || receipt.committing || receipt.draftId ||
          state.tasks.length || wasApproval || this.controller.hasDraft()) {
        this.rateLimited();
        return { generate: false, blocked: true };
      }
      this.controller.online.invalidate();
      this.cancellation = new AbortController();
      this.setLocal(true);
      return this.localTurn(v.turnId, turn.text);
    }
    if (v.action === "turn") {
      if (typeof v.text !== "string" || !v.text.trim() || v.text.length > 4000)
        throw new Error("Invalid input");
      if (v.resume !== undefined && typeof v.resume !== "boolean") throw new Error("Invalid resume option");
      const heardReviewId = v.heardReviewId;
      if (heardReviewId !== undefined && heardReviewId !== null &&
          (typeof heardReviewId !== "string" || !/^[\w-]{1,100}$/.test(heardReviewId)))
        throw new Error("Invalid review playback");
      const previous = this.turns.get(v.turnId);
      let returningToModel = false;
      // Return to the shared native model only at a NEW input boundary after
      // cooldown, when no local financial review/intention can be lost.
      if (this.local && !previous && !this.localReplies.has(v.turnId) &&
          !this.controller.hasDraft() && Date.now() >= this.modelRetryAt) {
        this.setLocal(false);
        returningToModel = true;
        this.cancellation = new AbortController();
      }
      if (this.local) {
        if (previous && previous.text !== v.text) throw new Error("Conflicting turn");
        return this.localTurn(v.turnId, v.text, heardReviewId);
      }
      if (previous) {
        if (previous.text !== v.text) throw new Error("Conflicting turn");
        if (!v.resume) return { ...await previous.result, generate: false };
      }
      if (!await this.controller.online.admission(v.turnId, v.text, v.resume === true)) {
        const receipt = v.resume ? await this.controller.online.recoveredReceipt(v.turnId) : undefined;
        if (receipt) await this.replied(receipt);
        return { consumed: false, generate: false, receipt: receipt ? voiceReply(receipt) : undefined,
          context: modelContext(await this.controller.online.context()) };
      }
      this.cancellation.abort();
      this.cancellation = new AbortController();
      this.turn = v.turnId;
      const generation = ++this.generation;
      this.controller.online.beginTurn(v.turnId, v.text, v.createdAt as number | undefined, v.resume === true);
      this.heard(v.turnId, v.text);
      const result = (async () => {
        const { employers, ...facts } = modelContext(await this.controller.online.context());
        if (this.closed || generation !== this.generation) return { consumed: false, generate: false };
        const context = { ...facts, recentLocalConversation: returningToModel ? this.controller.online.recentHistory(v.turnId as string) : undefined,
          recovery: v.resume ? this.controller.online.recoveryContext(v.turnId as string) : undefined,
          employers: employers.slice(0, 8), employerCount: employers.length, nextOffset: employers.length > 8 ? 8 : undefined };
        const snapshot = this.controller.online.currentReply();
        if (snapshot && !this.closed && generation === this.generation)
          await this.replied({ ...snapshot, navigate: undefined, saved: undefined, say: "" });
        return { consumed: false, generate: true, context };
      })();
      // Keep retry IDs bounded without expiring an active conversation.
      if (this.turns.size >= 256) this.turns.delete(this.turns.keys().next().value!);
      this.turns.set(v.turnId, { text: v.text, result });
      return result;
    }
    if (this.local || v.turnId !== this.turn)
      return this.rejection("stale_tool_call", "The user turn changed. Read current notebook context before proposing another action.");
    if (typeof v.callId !== "string" || !/^[\w-]{1,128}$/.test(v.callId))
      return this.rejection("invalid_call_id", "Use the stable bridge-normalized tool call ID.");
    const rejectionKey = JSON.stringify([this.generation, v.command, modelDraft(this.controller.online.view())]);
    if (this.rejected.has(rejectionKey)) return this.rejected.get(rejectionKey);
    const reject = (result: unknown) => {
      if (this.rejected.size >= 256) this.rejected.delete(this.rejected.keys().next().value!);
      this.rejected.set(rejectionKey, result);
      this.rejected.set(JSON.stringify([this.generation, v.command, modelDraft(this.controller.online.view())]), result);
      return result;
    };
    let command;
    try {
      command = validateCommand(v.command);
    } catch (error) {
      // Revoke the obsolete review, but retain draft identity and every valid
      // fact. The model can correct this proposal in the SAME admitted turn.
      this.controller.online.invalidate();
      const reason = error instanceof Error ? error.message : "Invalid command";
      const guidance = reason === "Conflicting amounts"
        ? " Send either amount (unclassified) OR earned/received, never both."
        : " Correct the rejected fields and retry with a new call ID.";
      return reject({ ...this.rejection("invalid_command", reason, guidance),
        draft: modelDraft(this.controller.online.currentReply()?.draft),
        missing: this.controller.online.currentReply()?.missing,
        recovery: { draft: modelDraft(this.controller.online.view()), missing: this.controller.online.currentReply()?.missing, turnId: this.turn } });
    }
    const digest = JSON.stringify(
      Object.fromEntries(Object.entries(command).sort()),
    );
    const callKey = `${v.turnId}:${v.callId}`;
    const old = this.calls.get(callKey);
    if (old) {
      if (old.digest !== digest)
        return this.rejection("conflicting_tool_call", "A tool call ID was reused with different arguments. Retry the corrected proposal with a new call ID.");
      return old.result;
    }
    if (this.calls.size >= 256) this.calls.delete(this.calls.keys().next().value!);
    const generation = this.generation;
    const signal = this.cancellation.signal;
    const result = (async () => {
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      let reply: Reply;
      try {
        reply = await this.controller.online.execute(command, v.turnId as string, signal);
      } catch (error) {
        if (this.closed || generation !== this.generation) throw new Error("Obsolete request; inspect the notebook for any committed outcome");
        const current = await this.controller.online.context();
        return reject({ ...this.rejection(error instanceof NotebookError ? "proposal_rejected" : "outcome_unconfirmed",
          error instanceof NotebookError ? error.message : "Check the notebook before retrying. No rollback or successful save is assumed."),
          recovery: { draft: modelDraft(current.draft), missing: current.missing, turnId: current.turnId,
            authorization: "fresh_review_required", retry: "Correct the rejected arguments; do not repeat them. Use target active for revise/review or the authoritative identity. Never cancel or recreate for recovery. Keep technical errors internal." } });
      }
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      await this.replied(reply);
      // Exact amounts/answers and current draft. No arbitrary DB access.
      const pending = (await this.controller.online.context()).tasks;
      // These are verified tool outcomes, never model-claimed success. Multiple
      // intentions/history inspections still need the native model's next step.
      const readOnlyAnswer = command.operation === "query_balance" || command.operation === "generate_statement";
      // Persistence alone cannot establish that the user's entire request is
      // answered (including intentions not prepared yet). Require the model's
      // explicit completion signal AND no unfinished device-owned tasks.
      const terminal = command.finalResponse === true && !pending.length && (readOnlyAnswer || !reply.expectsAnswer) && !!reply.say &&
        ((!!reply.saved?.length || !!reply.alreadySaved) || command.operation === "cancel_entry" ||
         command.operation === "query_balance" || command.operation === "generate_statement");
      return { reply: voiceReply(reply), delivery: terminal ? "terminal" : "continue" };
    })();
    this.calls.set(callKey, { digest, result });
    return result;
  }

  private rejection(code: string, reason: string, guidance = "") {
    // These reasons come only from our fixed validation errors, never model
    // arguments, financial values, transcripts, IDs or credentials.
    console.warn("notebook_command_rejected", { code, reason });
    return { error: true, code, reason, message: reason + guidance +
      " Preserve existing draft facts; use its current ID/revision. A fresh review is required before saving." };
  }

  private localTurn(id: string, text: string, heardReviewId?: string | null) {
    const existing = this.localReplies.get(id);
    if (existing) {
      if (existing.text !== text) throw new Error("Conflicting turn");
      return existing.result.then(() => ({ generate: false as const }));
    }
    const result = (async (): Promise<LocalReply> => {
      this.heard(id, text);
      this.controller.online.submit(id, text);
      this.controller.online.remember({ id, role: "user", text, turnId: id });
      const reply = await this.controller.handle(text, this.cancellation.signal, { heardReviewId });
      this.controller.online.finishLocally(id);
      if (reply.say) this.controller.online.remember({ id: `local:${id}`, role: "assistant", text: reply.say, turnId: id });
      if (!this.closed) await this.replied({ ...reply, turnId: id }, true);
      if (this.closed) return { generate: false };
      return { generate: false, handled: true, localSay: reply.say, localReviewId: reply.localReviewId };
    })();
    if (this.localReplies.size >= 256) this.localReplies.delete(this.localReplies.keys().next().value!);
    this.localReplies.set(id, { text, result });
    return result;
  }
}

/** Bounded disclosure: aggregate facts and explicitly requested record history only. */
function voiceReply(reply: Reply) {
  const { say: _querySay, ...queryFacts } = reply.queryResult ?? {};
  const result = {
    say: reply.say,
    phase: reply.phase,
    expectsAnswer: reply.expectsAnswer,
    ignored: reply.ignored,
    draft: modelDraft(reply.draft),
    saved: !!reply.saved?.length,
    savedCount: reply.saved?.length ?? 0,
    alreadySaved: reply.alreadySaved,
    navigate: reply.navigate,
    queryResult: reply.queryResult
      ? {
          ...queryFacts,
          rows: reply.queryResult.rows.slice(0, 8),
          employerCount: reply.queryResult.rows.length,
        }
      : undefined,
    balances: reply.queryResult ? undefined : reply.balances?.slice(0, 8),
    reviewId: reply.reviewId,
    review: reply.review,
    turnId: reply.turnId,
    missing: reply.missing,
    history: [] as object[],
    historyNextOffset: reply.historyNextOffset,
    historyTruncated: reply.historyTruncated,
  };
  for (const row of reply.history ?? []) {
    result.history.push({ id: row.id, employerId: row.employerId, type: row.type,
      amountPaise: row.amountPaise, effectiveDate: row.effectiveDate, work: row.work, correctsId: row.correctsId });
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 13000) {
      result.history.pop();
      result.historyNextOffset = (reply.historyOffset ?? 0) + result.history.length;
      result.historyTruncated = true;
      break;
    }
  }
  return result;
}

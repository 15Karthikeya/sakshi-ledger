import type { ReviewStatus, ReviewView, TurnReceipt, TurnStatus } from "./lifecycle";
import { decimalPaise, type Command } from "./commands";
import type { DraftView, Reply } from "./controller";
import type { LedgerService } from "../domain/ledgerService";
import type { BalanceSummary, Lang, Transaction } from "../domain/types";
import { queryLedger } from "../domain/queries";
import { validDate, addDays } from "../domain/dates";
import { ui } from "../i18n/ui";
import { formatINR } from "../domain/money";
import { messages } from "../i18n/messages";
import { isStandaloneApproval } from "../nlu/text";

type Draft = {
  originTurnId?: string;
  id: string; version: number; status: "incomplete" | "review" | "saving" | "saved" | "cancelled" | "uncertain";
  employerId?: string; employerName?: string; earnedPaise?: number; paidPaise?: number;
  unclassifiedPaise?: number;
  date: string; earnedDate?: string; receivedDate?: string; work?: string; recordId?: string; reversal?: boolean;
  duplicateDecision?: "another" | "replace"; duplicateIds?: string[];
  needsDate?: boolean;
  unresolved?: Command["uncertainty"];
  original?: NonNullable<DraftView["original"]>;
};
type Review = { id: string; draftId: string; revision: number; turn: string; at: number; ledger: string; status: ReviewStatus; text: string };
type Turn = { id: string; text: string; review?: Review };
export type MemoryMessage = { id: string; role: "user" | "assistant"; text: string; interrupted?: boolean; createdAt?: number; turnId?: string; responseId?: string; part?: number };
export class NotebookError extends Error {}

/** Device-owned financial state, NOT a natural-language interpreter.
 * Only the native model interprets online language. This boundary validates its
 * proposals and binds authorization to a real, later user turn and exact review.
 * State lives with the notebook session, not the mounted chat or media connection.
 */
export class NotebookState {
  readonly conversationId: string;
  private drafts = new Map<string, Draft>();
  private active?: string;
  private review?: Review;
  private turn?: Turn;
  private memory: MemoryMessage[] = [];
  private query?: { metric: "balance" | "earned" | "received"; employerIds?: string[]; from?: string; to?: string };
  private referenceEmployerId?: string;
  private queue: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private lastReply?: Reply;
  private focus: "draft" | "query" | "conversation" = "conversation";
  private inputPending: "voice" | "text" | undefined;
  private pendingTools = 0;
  private receipts = new Map<string, TurnReceipt>();
  private order = 0;
  private recoveringTurn = false;
  private listeners = new Set<() => void>();
  private revision = 0;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.revision;
  private changed() { this.revision++; this.listeners.forEach(fn => fn()); }
  turns() { return [...this.receipts.values()].map(t => ({ ...t })); }
  beginInput(source: "voice" | "text" = "voice") { this.inputPending = source; this.changed(); }
  endInput() { if (this.inputPending) { this.inputPending = undefined; this.changed(); } }
  releaseVoiceInput(turnId: string, responseId: string) {
    if (this.inputPending === "voice" && this.turn?.id === turnId && this.receipts.get(turnId)?.responseId === responseId) this.endInput();
  }
  recovery() { return this.turns().reverse().find(t => t.resumable && ["submitted", "accepted", "processing", "interrupted", "failed", "uncertain"].includes(t.status)); }
  recoveryAction(connected: boolean) {
    const request = this.recovery();
    if (!request || (connected && ["submitted", "accepted", "processing"].includes(request.status))) return;
    return { request, kind: request.status === "uncertain" && request.committing ? "reconcile" as const
      : ["submitted", "failed"].includes(request.status) ? "retry" as const : "continue" as const };
  }
  finishLocally(id: string) {
    const receipt = this.receipts.get(id);
    if (!receipt) return;
    receipt.responseId = undefined;
    receipt.retryAt = undefined;
    this.setStatus(id, "completed", false);
    this.endInput();
  }
  failure(id: string, reason: NonNullable<TurnReceipt["failure"]>, retryAt?: number) {
    const receipt = this.receipts.get(id);
    if (!receipt || this.turn?.id !== id || !receipt.resumable) return { announce: false };
    const exhausted = (receipt.recoveryAttempts ?? 0) >= 2;
    const announce = !receipt.failureAnnounced || exhausted || (["context", "permanent"].includes(reason) && receipt.failure !== reason);
    receipt.failureAnnounced = true;
    receipt.failure = reason;
    receipt.retryAt = retryAt;
    this.setStatus(id, receipt.committing ? "uncertain" : "failed", true);
    return { announce, exhausted };
  }
  automaticRecovery() {
    const receipt = this.recovery();
    if (!receipt || receipt.retryAt === undefined || (receipt.recoveryAttempts ?? 0) >= 2 ||
        this.inputPending || this.pendingTools || ["context", "permanent"].includes(receipt.failure ?? "")) return;
    return receipt;
  }
  claimRecovery(id: string) {
    const request = this.automaticRecovery();
    if (!request || request.id !== id || request.retryAt! > Date.now()) return false;
    const receipt = this.receipts.get(id)!;
    receipt.recoveryAttempts = (receipt.recoveryAttempts ?? 0) + 1;
    receipt.retryAt = undefined;
    this.changed();
    return true;
  }
  async recoveredReceipt(id: string): Promise<Reply | undefined> {
    await this.context(); // Serializes behind, and reconciles, accepted writes.
    const receipt = this.receipts.get(id);
    if (!receipt?.draftId) return;
    const d = this.drafts.get(receipt.draftId);
    if (d?.status !== "saved" || !this.financialComplete(receipt)) return;
    const saved = (await this.ledger.transactions()).filter(row => row.commandId === d.id);
    if (!saved.length) return;
    const balance = await this.ledger.summary({ employerId: saved[0].employerId });
    return { say: this.savedMessage(d, balance), phase: "COMPLETED", expectsAnswer: false,
      turnId: id, saved, alreadySaved: true,
      balances: [{ employerId: saved[0].employerId, name: d.employerName ?? "", balancePaise: balance.balancePaise, kind: balance.kind }] };
  }
  recoveryContext(id: string) {
    const receipt = this.receipts.get(id);
    return { authorization: "fresh_review_required", operations: (receipt?.draftIds ?? []).flatMap(key => {
      const draft = this.drafts.get(key);
      return draft ? [{ id: draft.id, revision: draft.version, status: draft.status,
        employerName: draft.employerName, earnedPaise: draft.earnedPaise, paidPaise: draft.paidPaise,
        unclassifiedPaise: draft.unclassifiedPaise, work: draft.work, missing: this.missing(draft),
        date: draft.date, earnedDate: draft.earnedDate, receivedDate: draft.receivedDate }] : [];
    }) };
  }
  failedSend(id: string, permanent = false) {
    const receipt = this.receipts.get(id);
    if (receipt && !["completed", "awaiting_clarification", "awaiting_authorization"].includes(receipt.status))
      this.setStatus(id, receipt.status === "submitted" ? "failed" : receipt.committing ? "uncertain" : "interrupted", true);
    this.endInput();
    if (receipt?.resumable) { receipt.failure = permanent ? "permanent" : "network"; receipt.retryAt = permanent ? undefined : Date.now() + 2000; this.changed(); }
  }
  async admission(id: string, text: string, resume: boolean) {
    if (!resume) {
      const known = this.receipts.get(id);
      if (known && known.text !== text) throw new NotebookError("Conflicting input ID");
      return !known || ["submitted", "failed"].includes(known.status);
    }
    await this.context();
    const receipt = this.receipts.get(id);
    if (receipt && receipt.text !== text) throw new NotebookError("Conflicting input ID");
    if (!receipt || receipt.status === "submitted" || receipt.status === "failed") return true;
    return resume && receipt.resumable && ["interrupted", "uncertain"].includes(receipt.status);
  }
  submit(id: string, text: string) {
    const old = this.receipts.get(id);
    if (old) { if (old.text !== text) throw new NotebookError("Conflicting input ID"); return old; }
    const receipt: TurnReceipt = { id, text, order: ++this.order, status: "submitted", resumable: true };
    this.receipts.set(id, receipt);
    this.inputPending = "text";
    if (this.receipts.size > 128) {
      const terminal = this.turns().find(t => !t.resumable && t.id !== this.turn?.id);
      if (terminal) this.receipts.delete(terminal.id);
    }
    this.changed(); return receipt;
  }
  private setStatus(id: string, status: TurnStatus, resumable: boolean) {
    const receipt = this.receipts.get(id);
    if (receipt) { receipt.status = status; receipt.resumable = resumable; this.changed(); }
  }
  private financialComplete(receipt: TurnReceipt) {
    const ids = receipt.draftIds ?? (receipt.draftId ? [receipt.draftId] : []);
    return ids.length > 0 && ids.every(id => ["saved", "cancelled"].includes(this.drafts.get(id)?.status ?? ""));
  }
  disconnected() {
    for (const receipt of this.receipts.values()) {
      if (["submitted", "accepted", "processing"].includes(receipt.status)) {
        receipt.status = receipt.committing ? "uncertain" : "interrupted";
        receipt.resumable = true;
        receipt.failure = "network"; receipt.retryAt = Date.now() + 2000;
      }
    }
    this.invalidate();
  }
  started(turnId: string, responseId: string) {
    const receipt = this.receipts.get(turnId);
    if (!receipt || this.turn?.id !== turnId) throw new NotebookError("Obsolete response");
    receipt.responseId = responseId;
    // A delayed native checkpoint cannot put a presented review or committed
    // operation back into Thinking.
    if (this.financialComplete(receipt)) this.setStatus(turnId, "completed", false);
    else if (this.validReview()?.turn === turnId && this.review?.status === "awaiting_authorization")
      this.setStatus(turnId, "awaiting_authorization", false);
    else this.setStatus(turnId, "processing", true);
  }
  completed(turnId: string, responseId: string, status: "completed" | "interrupted" | "failed", items: MemoryMessage[]) {
    const receipt = this.receipts.get(turnId);
    if (!receipt || receipt.responseId !== responseId) return;
    const obsolete = this.turn?.id !== turnId;
    items.forEach((item, part) => this.remember({ ...item, role: "assistant", turnId, responseId, part, interrupted: obsolete || status !== "completed" || item.interrupted }));
    const committed = this.financialComplete(receipt);
    if (committed) { this.setStatus(turnId, "completed", false); return; }
    if (obsolete) { this.setStatus(turnId, receipt.committing ? "uncertain" : "interrupted", false); return; }
    const active = receipt.draftId ? this.drafts.get(receipt.draftId) : undefined;
    if (receipt.committing || active?.status === "uncertain") this.setStatus(turnId, "uncertain", true);
    else if (this.validReview()?.status === "awaiting_authorization") this.setStatus(turnId, "awaiting_authorization", false);
    else if (status !== "completed") this.setStatus(turnId, status, this.turn?.id === turnId);
    else this.setStatus(turnId, active?.status === "saved" ? "completed"
      : this.validReview()?.status === "awaiting_authorization" ? "awaiting_authorization"
      : active?.status === "incomplete" ? "awaiting_clarification" : "completed", false);
  }
  private validReview() {
    const review = this.review;
    if (review && this.now().getTime() - review.at > 120000 && ["prepared", "awaiting_authorization"].includes(review.status))
      review.status = "expired";
    return review;
  }
  reviewView(): ReviewView | undefined {
    const r = this.validReview();
    if (!r) return;
    const d = this.drafts.get(r.draftId);
    const valid = r.status === "awaiting_authorization" && d?.status === "review" && d.version === r.revision && this.active === d.id;
    return { id: r.id, draftId: r.draftId, revision: r.revision, status: r.status,
      canSave: valid && r.turn === this.turn?.id && !this.inputPending && !this.pendingTools && this.focus === "draft",
      canRespond: valid && !!this.turn && this.turn.review === r && r.turn !== this.turn.id,
      expiresAt: r.at + 120000 };
  }
  presentReview(id: string, revision?: number) {
    const r = this.validReview();
    if (r && r.id === id && (revision === undefined || r.revision === revision) && r.turn === this.turn?.id && !this.inputPending && r.status === "prepared") {
      r.status = "awaiting_authorization";
      this.setStatus(r.turn, "awaiting_authorization", false);
    }
  }
  /** Only the authenticated native controlled segment may request spoken presentation. */
  spokenReview(turnId: string, responseId: string, id: string, revision: number) {
    const receipt = this.receipts.get(turnId);
    if (this.turn?.id === turnId && receipt?.responseId === responseId) this.presentReview(id, revision);
  }
  interruptedReview(turnId: string, responseId: string, id: string, revision: number) {
    const r = this.validReview();
    if (this.turn?.id !== turnId || this.receipts.get(turnId)?.responseId !== responseId ||
        !r || r.turn !== turnId || r.id !== id || r.revision !== revision) return;
    this.supersedeReview();
    this.setStatus(turnId, "interrupted", false);
  }
  actions() {
    const d = this.focus === "draft" && this.active ? this.drafts.get(this.active) : undefined;
    const review = this.validReview();
    const receipt = this.turn ? this.receipts.get(this.turn.id) : undefined;
    const pending = !!this.inputPending || this.pendingTools > 0 ||
      (!!receipt && ["accepted", "processing"].includes(receipt.status) && !(review?.turn === this.turn?.id && review?.status === "awaiting_authorization"));
    const available = !!d && !pending && !["saved", "cancelled", "saving", "uncertain"].includes(d.status ?? "");
    return { pending, canSave: available && !!this.reviewView()?.canSave,
      canCancel: available && !!this.reviewView()?.canSave,
      canReview: available && !!d && !this.missing(d).length && (!review || review.status === "expired") };
  }
  expireReviews() { this.validReview(); this.changed(); }
  private supersedeReview() {
    const r = this.review;
    if (r && ["prepared", "awaiting_authorization"].includes(r.status)) r.status = "superseded";
    this.review = undefined;
    if (this.turn) this.turn.review = undefined;
    const d = this.active ? this.drafts.get(this.active) : undefined;
    if (d?.status === "review") d.status = "incomplete";
  }
  private retireDraftRequests(id: string) {
    for (const receipt of this.receipts.values()) if ((receipt.draftIds ?? [receipt.draftId]).includes(id) && !receipt.committing && this.financialComplete(receipt)) {
      receipt.status = "completed"; receipt.resumable = false;
    }
  }
  constructor(private ledger: LedgerService, private lang: () => Lang,
    private uuid: () => string = () => crypto.randomUUID(), private now: () => Date = () => new Date()) {
    this.conversationId = this.uuid();
  }
  remember(message: MemoryMessage) {
    const index = this.memory.findIndex(m => m.id === message.id);
    const value = { ...message, text: message.role === "user" ? message.text : message.text.slice(0, 2000), createdAt: message.createdAt ?? this.memory[index]?.createdAt ?? this.now().getTime() };
    if (index < 0) this.memory.push(value); else this.memory[index] = value;
    this.memory.sort((a, b) => {
      const left = this.receipts.get(a.turnId ?? a.id)?.order ?? 0;
      const right = this.receipts.get(b.turnId ?? b.id)?.order ?? 0;
      return left - right || (a.role === b.role ? (a.part ?? 0) - (b.part ?? 0) : a.role === "user" ? -1 : 1);
    });
    const users = this.memory.flatMap((row, i) => row.role === "user" ? [i] : []);
    if (users.length > 20) this.memory = this.memory.slice(users[users.length - 20]);
    this.memory = this.memory.slice(-160);
  }
  history(offset = 0) {
    const rows: MemoryMessage[] = [];
    for (const row of this.memory.slice(offset, offset + 10)) {
      if (new TextEncoder().encode(JSON.stringify([...rows, row])).length > 14000) break;
      rows.push(row);
    }
    return { messages: rows, nextOffset: offset + rows.length < this.memory.length ? offset + rows.length : undefined };
  }
  recentHistory(excludeTurnId?: string) {
    const messages: MemoryMessage[] = [];
    for (const item of this.memory.filter(row => row.turnId !== excludeTurnId).slice(-6).reverse()) {
      if (new TextEncoder().encode(JSON.stringify([item, ...messages])).length > 2500) break;
      messages.unshift(item);
    }
    return messages;
  }
  beginTurn(id: string, text: string, createdAt?: number, resume = false) {
    const receipt = this.submit(id, text);
    if (this.turn?.id === id && !resume) return;
    if (this.turn && this.turn.id !== id) {
      const previous = this.receipts.get(this.turn.id);
      if (previous) {
        previous.resumable = false;
        if (["accepted", "processing"].includes(previous.status)) previous.status = previous.committing ? "uncertain" : "interrupted";
      }
    }
    receipt.retryAt = undefined;
    receipt.failure = undefined;
    this.recoveringTurn = resume;
    if (resume) this.supersedeReview();
    this.epoch++;
    // An offer is eligible for exactly the next actual user turn. Queries,
    // corrections, interruptions and subject changes cannot reuse an old yes.
    const offered = this.validReview()?.status === "awaiting_authorization" && this.review?.turn === this.turn?.id ? this.review : undefined;
    if (!offered) this.supersedeReview();
    this.turn = { id, text, review: offered };
    this.inputPending = undefined;
    this.focus = this.active && !["saved", "cancelled"].includes(this.drafts.get(this.active)!.status) ? "draft" : "conversation";
    this.remember({ id, role: "user", text, createdAt, turnId: id });
    receipt.status = "accepted"; receipt.resumable = true;
    this.changed();
  }
  invalidate() {
    this.inputPending = undefined;
    this.epoch++; this.supersedeReview();
    const d = this.active ? this.drafts.get(this.active) : undefined;
    if (d?.status === "review") d.status = "incomplete";
    if (this.lastReply && d?.status === "incomplete") this.lastReply = { ...this.lastReply, phase: "CLARIFYING", draft: this.view(), reviewId: undefined };
    this.changed();
  }
  reset() {
    this.invalidate(); this.drafts.clear(); this.active = undefined;
    this.memory = []; this.turn = undefined; this.lastReply = undefined;
    this.query = undefined; this.referenceEmployerId = undefined;
    this.receipts.clear(); this.changed();
  }
  async settle() { this.invalidate(); await this.queue; }
  currentReply(): Reply | undefined {
    if (!this.lastReply) return;
    const active = this.view();
    const draft = this.focus === "draft" && active?.status !== "cancelled" ? active : undefined;
    return { ...this.lastReply, draft, queryResult: this.focus === "query" ? this.lastReply.queryResult : undefined, actions: this.actions(), review: this.focus === "draft" ? this.reviewView() : undefined, reviewId: this.reviewView()?.canSave ? this.reviewView()?.id : undefined, phase: draft?.status === "saved" ? "COMPLETED" : draft?.status === "cancelled" ? "IDLE"
      : draft?.status === "incomplete" ? "CLARIFYING" : this.lastReply.phase,
      expectsAnswer: draft?.status === "incomplete" || draft?.status === "review" };
  }
  view(): DraftView | undefined {
    const d = this.active ? this.drafts.get(this.active) : undefined;
    return d ? { id: d.id, originTurnId: d.originTurnId, version: d.version, status: d.status, employerName: d.employerName,
      earnedPaise: d.earnedPaise, paidPaise: d.paidPaise, unclassifiedPaise: d.unclassifiedPaise,
      operation: d.reversal ? "reversal" : d.recordId ? "correction" : "entry", original: d.original,
      deltaPaise: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0), date: (d.earnedPaise !== undefined ? d.earnedDate : d.receivedDate) ?? d.date, earnedDate: d.earnedDate, receivedDate: d.receivedDate, work: d.work } : undefined;
  }
  async context() {
    await this.queue; // Reconcile accepted writes before deciding to resume them.
    const committed = await this.ledger.transactions();
    let reconciled = false;
    for (const draft of this.drafts.values()) {
      if (committed.some(t => t.commandId === draft.id)) {
        if (draft.status !== "saved") reconciled = true;
        draft.status = "saved";
        draft.employerId = committed.find(t => t.commandId === draft.id)?.employerId ?? draft.employerId;
        for (const receipt of this.receipts.values()) if (receipt.draftId === draft.id && this.financialComplete(receipt)) {
          receipt.committing = false; receipt.status = "completed"; receipt.resumable = false;
        }
      } else if (draft.status === "uncertain") {
        reconciled = true;
        draft.status = "incomplete";
        for (const receipt of this.receipts.values()) if (receipt.draftId === draft.id) {
          receipt.committing = false; receipt.status = "interrupted"; receipt.resumable = true;
        }
      }
    }
    if (reconciled) this.changed();
    return { conversationId: this.conversationId, today: this.ledger.today(), lang: this.lang(),
      employers: await this.ledger.employers(), draft: this.view(),
      tasks: [...this.drafts.values()].filter(d => !["saved", "cancelled"].includes(d.status)).map(d => ({
        id: d.id, originTurnId: d.originTurnId, revision: d.version, status: d.status, employerName: d.employerName?.slice(0, 40),
        date: d.date, earnedDate: d.earnedDate, receivedDate: d.receivedDate, earnedPaise: d.earnedPaise, paidPaise: d.paidPaise, unclassifiedPaise: d.unclassifiedPaise,
      })), query: this.query, referenceEmployerId: this.referenceEmployerId,
      missing: this.active ? this.missing(this.drafts.get(this.active)!) : [],
      turnId: this.turn?.id, offeredReview: this.reviewView()?.canRespond && this.turn?.review ? {
        id: this.turn.review.id, draftId: this.turn.review.draftId,
        revision: this.turn.review.revision, turn: this.turn.review.turn,
      } : undefined,
      requests: this.turns().slice(-20).map(({ text: _text, ...receipt }) => receipt),
      // No transcript is persisted to IndexedDB or sent in ordinary context pages.
    };
  }
  private answer(say = "", extra: Partial<Reply> = {}): Reply {
    const d = this.view();
    this.lastReply = { say, turnId: this.turn?.id, review: this.reviewView(), phase: d?.status === "review" ? "CONFIRMING" : d?.status === "incomplete" ? "CLARIFYING" : "IDLE",
      expectsAnswer: d?.status === "incomplete" || d?.status === "review", draft: d,
      missing: this.active ? this.missing(this.drafts.get(this.active)!) : [], ...extra };
    this.changed(); return this.lastReply;
  }
  private missing(d: Draft) {
    return [...new Set([...(!d.employerName ? ["employer"] : []),
      ...(d.unclassifiedPaise !== undefined ? ["kind"] : !d.reversal && d.earnedPaise === undefined && d.paidPaise === undefined ? ["amount_or_kind"] : []),
      ...(d.needsDate ? ["date"] : []), ...(d.unresolved ? [d.unresolved] : []), ...(d.reversal && !d.recordId ? ["record"] : []),
      ...(d.duplicateIds?.length && d.duplicateDecision !== "another" && !d.recordId ? ["duplicate_decision"] : [])])];
  }
  private ensure(turnId: string, epoch: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.turn?.id !== turnId || this.epoch !== epoch) throw new NotebookError("Obsolete notebook proposal");
  }
  execute(command: Command, turnId: string, signal?: AbortSignal): Promise<Reply> {
    const epoch = this.epoch;
    this.pendingTools++; this.changed();
    const result = this.queue.then(() => {
      this.ensure(turnId, epoch, signal);
      return this.apply(command, turnId, epoch, signal);
    });
    const settled = result.finally(() => { this.pendingTools--; this.changed(); });
    this.queue = settled.catch(() => undefined);
    return settled;
  }
  private async apply(c: Command, turn: string, epoch: number, signal?: AbortSignal): Promise<Reply> {
    const check = () => this.ensure(turn, epoch, signal);
    if (this.recoveringTurn && ["prepare_entry", "reverse_entry"].includes(c.operation) &&
        this.receipts.get(turn)?.draftIds?.length)
      throw new NotebookError("Recovery must inspect or resume existing operation IDs, never recreate them. Ask about any unprepared intention separately.");
    const employers = await this.ledger.employers(); check();
    const all = await this.ledger.transactions(); check();
    const m = messages(this.lang());
    if (["query_balance", "generate_statement", "inspect_history"].includes(c.operation)) {
      this.focus = "query";
      const receipt = this.receipts.get(turn);
      if (receipt) receipt.draftId = undefined;
      this.supersedeReview();
      let ids = c.employerIds ?? (c.employerId ? [c.employerId] : undefined);
      if (c.employerName) {
        const matches = employers.filter(e => [e.name, ...e.aliases].some(n => n.toLocaleLowerCase() === c.employerName!.toLocaleLowerCase()));
        if (matches.length !== 1) throw new NotebookError("Resolve an exact employer ID with notebook_context first");
        ids = [matches[0].id];
      }
      const q = { metric: c.metric ?? "balance" as const, employerIds: ids,
        from: c.from ?? (c.week ? addDays(this.ledger.today(), -6) : undefined), to: c.to ?? c.date };
      const result = queryLedger(all, employers, q, this.ledger.today(), this.lang());
      this.query = q;
      if (ids?.length === 1) this.referenceEmployerId = ids[0];
      if (c.operation === "generate_statement") {
        if (ids && ids.length > 1) throw new NotebookError("Open a statement for one employer or all employers");
        return this.answer(m.statementReady(ids ? employers.find(e => e.id === ids[0])!.name : ""), {
          navigate: { screen: "statement", employerId: ids?.[0], period: { from: q.from, to: q.to } },
        });
      }
      if (c.operation === "inspect_history") {
        const rows = all.filter(r => (!ids || ids.includes(r.employerId)) && (!q.from || r.effectiveDate >= q.from) && r.effectiveDate <= (q.to ?? this.ledger.today()))
          .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        // Explicit paged history is projected separately by the gateway.
        const offset = c.offset ?? 0, limit = c.limit ?? 6;
        return this.answer(result.say, { queryResult: result, history: rows.slice(offset, offset + limit), historyOffset: offset,
          historyNextOffset: offset + limit < rows.length ? offset + limit : undefined, historyTruncated: offset + limit < rows.length });
      }
      return this.answer(result.say, { queryResult: result });
    }
    if (c.operation === "request_clarification") {
      const existing = c.draftId ? this.drafts.get(c.draftId) : this.active ? this.drafts.get(this.active) : undefined;
      const facts = [c.employerId, c.employerName, c.earned, c.received, c.amount, c.date, c.earnedDate, c.receivedDate, c.dailyRate, c.work].some(value => value !== undefined);
      if (!facts && !c.draftId && !(existing && !["saved", "cancelled"].includes(existing.status) && c.uncertainty)) {
        this.supersedeReview();
        this.focus = existing && !["saved", "cancelled"].includes(existing.status) ? "draft" : "conversation";
        return this.answer();
      }
      // Clarification is a structured draft update, not a dead end that drops
      // facts. Reuse the exact current identity; explicit stale revisions still
      // pass through the ordinary validation below.
      const revise = existing && !["saved", "cancelled"].includes(existing.status) && !c.newTask;
      c = { ...c, operation: revise ? "revise_entry" : "prepare_entry",
        ...(revise ? { draftId: c.draftId ?? existing.id, revision: c.revision ?? existing.version } : {}) };
      if (this.recoveringTurn && !revise && this.receipts.get(turn)?.draftIds?.length)
        throw new NotebookError("Resume the existing intention during recovery; never recreate it");
    }
    let d = c.draftId ? this.drafts.get(c.draftId) : this.active ? this.drafts.get(this.active) : undefined;
    // Only non-committing proposals may explicitly bind to the device-owned
    // active draft in this authenticated turn. Never overwrite supplied identity.
    if (c.target === "active" && ["revise_entry", "review_entry"].includes(c.operation)) {
      const active = this.active ? this.drafts.get(this.active) : undefined;
      if (!active || ["saved", "cancelled", "saving", "uncertain"].includes(active.status) ||
          (c.draftId !== undefined && c.draftId !== active.id) ||
          (c.revision !== undefined && c.revision !== active.version))
        throw new NotebookError("Use the current draft ID and revision");
      d = active;
      c = { ...c, draftId: c.draftId ?? active.id, revision: c.revision ?? active.version };
    }
    this.focus = "draft";
    const existingReview = this.validReview();
    // A model may select review_entry again after a spoken yes. Preserve the
    // user's response to the already presented review instead of replacing it.
    // The normal approval path below still checks identity, expiry and ledger.
    if (c.operation === "review_entry" && d && c.draftId === d.id && c.revision === d.version &&
        this.reviewView()?.canRespond && this.turn?.review && isStandaloneApproval(this.turn.text)) {
      c = { operation: "respond_to_review", draftId: d.id, revision: d.version,
        reviewId: this.turn.review.id, decision: "approve", evidence: this.turn.text,
        finalResponse: c.finalResponse };
    }
    if (c.operation === "review_entry" && d && c.draftId === d.id && c.revision === d.version &&
        existingReview?.turn === turn && existingReview.draftId === d.id && existingReview.revision === d.version &&
        ["prepared", "awaiting_authorization"].includes(existingReview.status) && existingReview.ledger === JSON.stringify(all))
      return this.answer(existingReview.text, { reviewId: existingReview.id });
    if (d && all.some(record => record.commandId === d!.id)) d.status = "saved";
    if (c.operation === "respond_to_review") {
      if (!d || d.status === "saved" || c.draftId !== d.id || c.revision !== d.version) throw new NotebookError("Review no longer matches the draft");
      const offered = this.turn!.review;
      if (!this.reviewView()?.canRespond || !offered || c.reviewId !== offered.id || offered.draftId !== d.id || offered.revision !== d.version ||
        offered.turn === turn || this.now().getTime() - offered.at > 120000 || !c.evidence?.trim() ||
        !this.turn!.text.includes(c.evidence) || c.evidence.trim() !== this.turn!.text.trim())
        throw new NotebookError("A new user response to this exact review is required");
      if (c.decision === "reject") { this.supersedeReview(); d.status = "incomplete"; return this.answer(); }
      if (c.decision !== "approve") throw new NotebookError("Resolve the user's review decision first");
      this.supersedeReview(); // single-use, even if persistence has an uncertain result
      return this.commit(d, offered, check);
    }
    this.supersedeReview();
    if (c.operation === "resume_entry") {
      if (!d || c.draftId !== d.id || c.revision !== d.version || d.status === "saved") throw new NotebookError("Select the current unfinished draft ID and revision");
      this.active = d.id; d.status = "incomplete"; this.review = undefined;
    }
    if (c.operation === "cancel_entry") {
      if (!d || c.draftId !== d.id || c.revision !== d.version || d.status === "saved") throw new NotebookError("Select the current unfinished draft ID and revision");
      d.status = "cancelled"; this.active = d.id; this.review = undefined;
      this.retireDraftRequests(d.id);
      return this.answer(m.cancelled(), { cancelledDraft: true, receiptDraft: this.view() });
    }
    if (c.operation === "prepare_entry" || c.operation === "reverse_entry") {
      // An existing unfinished task MUST be revised explicitly. A new intention
      // is a separate stable draft; it never overwrites a suspended task.
      if (c.draftId) throw new NotebookError("Use revise_entry for an existing draft");
      if (d && !["saved", "cancelled"].includes(d.status) && !c.newTask)
        throw new NotebookError("An unfinished draft exists. Revise its ID/revision; set newTask only for a genuinely separate intention");
      if ([...this.drafts.values()].filter(x => !["saved", "cancelled"].includes(x.status)).length >= 16)
        throw new NotebookError("Finish or cancel an unfinished draft first");
      d = { id: this.uuid(), originTurnId: turn, version: 1, status: "incomplete", date: c.date ?? this.ledger.today(), reversal: c.operation === "reverse_entry" };
    } else {
      if (!d || !c.draftId || c.revision !== d.version || ["saved", "cancelled"].includes(d.status))
        throw new NotebookError("Use the current draft ID and revision");
      d = { ...d };
    }
    const before = JSON.stringify(d);
    if (c.employerId) {
      const e = employers.find(e => e.id === c.employerId);
      if (!e) throw new NotebookError("Unknown employer ID");
      d.employerId = e.id; d.employerName = e.name;
    } else if (c.employerName) {
      const exact = employers.filter(e => [e.name, ...e.aliases].some(n => n.toLocaleLowerCase() === c.employerName!.toLocaleLowerCase()));
      if (exact.length > 1) throw new NotebookError("Choose the employer ID");
      d.employerId = exact[0]?.id; d.employerName = c.employerName;
    }
    for (const key of c.clear ?? []) {
      if (key === "earned") delete d.earnedPaise;
      if (key === "received") delete d.paidPaise;
      if (key === "work") delete d.work;
      if (key === "employer") { delete d.employerId; delete d.employerName; }
    }
    if (c.earned !== undefined) d.earnedPaise = decimalPaise(c.earned);
    if (c.dailyRate !== undefined && c.workDays !== undefined) {
      const amount = decimalPaise(c.dailyRate) * c.workDays;
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new NotebookError("Invalid work total");
      d.earnedPaise = amount;
      if (!c.work) d.work = `${c.workDays} × ${formatINR(decimalPaise(c.dailyRate))}`;
    }
    if (c.received !== undefined) d.paidPaise = decimalPaise(c.received);
    if (c.amount !== undefined) {
      // Never infer a financial type from a generic amount or a previous entry.
      d.unclassifiedPaise = decimalPaise(c.amount);
      d.earnedPaise = undefined; d.paidPaise = undefined;
    } else if (c.earned !== undefined || c.received !== undefined || c.dailyRate !== undefined) delete d.unclassifiedPaise;
    if (c.work !== undefined) d.work = c.work;
    if (c.date !== undefined) { d.date = c.date; d.earnedDate = undefined; d.receivedDate = undefined; }
    if (c.earnedDate !== undefined) d.earnedDate = c.earnedDate;
    if (c.receivedDate !== undefined) d.receivedDate = c.receivedDate;
    if (c.uncertainty === "date") d.needsDate = true;
    else if (c.date !== undefined ||
        ((c.earnedDate !== undefined || c.receivedDate !== undefined) &&
          (d.earnedPaise === undefined || d.earnedDate !== undefined) &&
          (d.paidPaise === undefined || d.receivedDate !== undefined))) d.needsDate = false;
    if (c.uncertainty && c.uncertainty !== "date") d.unresolved = c.uncertainty;
    else if ((d.unresolved === "employer" && (c.employerId || c.employerName)) ||
        (["amount", "kind"].includes(d.unresolved ?? "") && (c.earned !== undefined || c.received !== undefined || c.dailyRate !== undefined)) ||
        (["ambiguous", "unsupported"].includes(d.unresolved ?? "") && [c.employerId, c.employerName, c.earned, c.received, c.date, c.recordId].some(v => v !== undefined))) d.unresolved = undefined;
    for (const date of [d.date, d.earnedDate, d.receivedDate])
      if (date !== undefined && (!validDate(date) || date > this.ledger.today())) throw new NotebookError("Invalid financial date");
    if (c.recordId) {
      const record = all.find(r => r.id === c.recordId);
      if (!record || record.type === "REVERSAL" || record.type === "CORRECTION" || all.some(r => r.correctsId === record.id && r.type === "REVERSAL"))
        throw new NotebookError("Select a current work or payment record");
      if (d.employerId && d.employerId !== record.employerId) throw new NotebookError("A correction cannot move a record to another employer");
      const e = employers.find(e => e.id === record.employerId)!;
      d.employerId = e.id; d.employerName = e.name; d.recordId = record.id;
      d.original = { id: record.id, amountPaise: record.amountPaise, date: record.effectiveDate, type: record.type, employerName: e.name };
      if (!c.date && c.operation === "prepare_entry") d.date = record.effectiveDate;
      if (d.reversal) { d.date = record.effectiveDate; d.earnedPaise = undefined; d.paidPaise = undefined; }
    }
    if (c.duplicateDecision) {
      if (c.duplicateDecision === "replace" && !d.recordId) throw new NotebookError("Select the exact record to replace");
      d.duplicateDecision = c.duplicateDecision;
    }
    const changed = before !== JSON.stringify(d);
    if (changed && !c.duplicateDecision) { d.duplicateDecision = undefined; d.duplicateIds = undefined; }
    if (changed && this.drafts.has(d.id)) { d.version++; d.status = "incomplete"; this.review = undefined; }
    check(); this.active = d.id; this.drafts.set(d.id, d);
    const receipt = this.receipts.get(turn);
    if (receipt) { receipt.draftId = d.id; receipt.draftIds = [...new Set([...(receipt.draftIds ?? []), d.id])]; }
    if (this.drafts.size > 64) {
      const oldest = [...this.drafts.values()].find(x => x.id !== d!.id && ["saved", "cancelled"].includes(x.status));
      if (oldest) this.drafts.delete(oldest.id);
    }
    if (d.employerId) this.referenceEmployerId = d.employerId;
    // A complete proposal always gets one final review. The former
    // reviewWhenReady hint remains accepted for wire compatibility.
    if (this.missing(d).length || c.deferReview)
      return this.answer();
    const reversed = new Set(all.filter(r => r.type === "REVERSAL").map(r => r.correctsId));
    const duplicates = all.filter(r => r.employerId === d!.employerId && !reversed.has(r.id) &&
      ((r.type === "WORK_LOGGED" && r.amountPaise === d!.earnedPaise && r.effectiveDate === (d!.earnedDate ?? d!.date) && (!d!.work || r.work === d!.work)) ||
       (r.type === "PAYMENT_RECEIVED" && r.amountPaise === d!.paidPaise && r.effectiveDate === (d!.receivedDate ?? d!.date))) && r.id !== d!.recordId);
    if (duplicates.length && d.duplicateDecision !== "another") {
      d.duplicateIds = duplicates.map(r => r.id);
      return this.answer("", { history: duplicates.slice(0, 20) });
    }
    d.duplicateIds = duplicates.map(r => r.id);
    const employerName = d.employerName;
    if (!employerName) throw new NotebookError("An employer is required for review");
    d.status = "review";
    this.review = { id: this.uuid(), draftId: d.id, revision: d.version, turn, at: this.now().getTime(), ledger: JSON.stringify(all), status: "prepared", text: "" };
    const original = d.recordId ? all.find(r => r.id === d!.recordId) : undefined;
    const prefix = original ? `${ui(this.lang())(d.reversal ? "Reversal" : "Correction")}: ${employerName}, ${ui(this.lang())(original.type === "PAYMENT_RECEIVED" ? "Received" : "Earned")}, ${formatINR(original.amountPaise)} (${original.effectiveDate}). ` : "";
    const reviewText = d.reversal ? `${prefix}${d.employerName}. ${ui(this.lang())("Please confirm")}` : prefix + m.confirm({ name: employerName,
      earned: d.earnedPaise, paid: d.paidPaise, delta: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0),
      date: (d.earnedPaise !== undefined ? d.earnedDate : d.receivedDate) ?? d.date, today: this.ledger.today(), yesterday: addDays(this.ledger.today(), -1) });
    const splitDates = d.earnedPaise !== undefined && d.paidPaise !== undefined && (d.earnedDate ?? d.date) !== (d.receivedDate ?? d.date);
    const finalReview = splitDates ? `${prefix}${employerName}. ${ui(this.lang())("Earned")}: ${formatINR(d.earnedPaise!)} (${d.earnedDate ?? d.date}). ${ui(this.lang())("Received")}: ${formatINR(d.paidPaise!)} (${d.receivedDate ?? d.date}). ${ui(this.lang())("Please confirm")}` : reviewText;
    this.review.text = finalReview;
    return this.answer(finalReview, { reviewId: this.review.id });
  }
  private async commit(d: Draft, review: Review, check: () => void): Promise<Reply> {
    const origin = this.turn?.id;
    const receipt = origin ? this.receipts.get(origin) : undefined;
    try { return await this.ledger.withExclusiveWrite(async () => {
      check();
      const all = await this.ledger.transactions(); check();
      if (JSON.stringify(all) !== review.ledger) throw new NotebookError("The ledger changed. Review the current draft again");
      let employerId = d.employerId;
      if (!employerId) {
        const employers = await this.ledger.employers(); check();
        const existing = employers.filter(e => e.name.toLocaleLowerCase() === d.employerName!.toLocaleLowerCase());
        if (existing.length > 1) throw new NotebookError("Choose the employer before saving");
        employerId = existing[0]?.id;
      }
      d.status = "saving"; review.status = "saving";
      if (receipt) { receipt.committing = true; receipt.draftId = d.id; }
      this.changed();
      // Beyond this point writes are intentionally not cancellable. The result
      // must be reconciled by stable command ID, never claimed to be rolled back.
      const newEmployer = employerId ? undefined : { id: `employer:${d.id}`, name: d.employerName!, aliases: [] };
      const targetEmployerId = employerId ?? newEmployer!.id;
      let saved: Transaction[] = [];
      let alreadySaved = false;
      if (d.reversal) {
        const result = await this.ledger.reverse(d.recordId!, d.id);
        alreadySaved = result.alreadySaved;
        saved = (await this.ledger.transactions()).filter(t => t.commandId === d.id);
      } else {
        const result = await this.ledger.commit({ commandId: d.id, employerId: targetEmployerId, newEmployer,
          date: d.date, earnedDate: d.earnedDate, receivedDate: d.receivedDate, earnedPaise: d.earnedPaise, paidPaise: d.paidPaise, work: d.work,
          reverseIds: d.recordId ? [d.recordId] : undefined });
        saved = result.saved; alreadySaved = result.alreadySaved;
        d.employerId = saved.find(row => row.type !== "REVERSAL")?.employerId ?? d.employerId;
      }
      d.status = "saved"; review.status = "saved"; this.review = undefined;
      if (receipt) { receipt.committing = false; receipt.status = this.financialComplete(receipt) ? "completed" : "processing"; receipt.resumable = !this.financialComplete(receipt); }
      this.referenceEmployerId = d.employerId;
      const balance = await this.ledger.summary({ employerId: d.employerId });
      const balances = [{ employerId: d.employerId!, name: d.employerName!, balancePaise: balance.balancePaise, kind: balance.kind }];
      if (this.turn?.id !== origin) {
        this.changed();
        return { say: this.savedMessage(d, balance), phase: "COMPLETED", expectsAnswer: false, turnId: origin, saved, alreadySaved, balances };
      }
      return this.answer(this.savedMessage(d, balance), { phase: "COMPLETED", saved, alreadySaved, balances, draft: this.view() });
    }); } catch (error) {
      if (receipt?.committing) {
        d.status = "uncertain"; review.status = "uncertain";
        receipt.failure = "network"; receipt.retryAt = Date.now() + 2000;
        this.setStatus(receipt.id, "uncertain", true);
      }
      this.changed(); throw error;
    }
  }
  private savedMessage(d: Draft, balance?: BalanceSummary) {
    if (balance) return messages(this.lang()).saved(messages(this.lang()).explain(d.employerName ?? "", balance));
    const t = ui(this.lang());
    const facts = d.reversal ? [t("Reversal")] : [
      ...(d.earnedPaise !== undefined ? [`${t("Earned")} ${formatINR(d.earnedPaise)}`] : []),
      ...(d.paidPaise !== undefined ? [`${t("Received")} ${formatINR(d.paidPaise)}`] : []),
    ];
    return messages(this.lang()).saved(`${d.employerName ?? ""}. ${facts.join(". ")}`);
  }
  async reviewFromUI(id: string, revision: number): Promise<Reply> {
    if (!this.turn) throw new NotebookError("No active conversation");
    this.invalidate();
    return this.execute({ operation: "review_entry", draftId: id, revision }, this.turn.id);
  }
  async confirmFromUI(id: string, revision: number): Promise<Reply> {
    const d = this.drafts.get(id), offered = this.review;
    if (!this.actions().canSave || !d || !offered || offered.draftId !== id || offered.revision !== revision || d.version !== revision)
      throw new NotebookError("Review this draft again before saving");
    this.pendingTools++;
    this.invalidate();
    const epoch = this.epoch;
    const result = this.queue.then(() => this.commit(d, offered, () => { if (epoch !== this.epoch) throw new NotebookError("Draft changed"); }))
      .finally(() => { this.pendingTools--; this.changed(); });
    this.queue = result.catch(() => undefined);
    return result;
  }
  async cancelFromUI(id: string, revision: number): Promise<Reply> {
    const d = this.drafts.get(id);
    if (!this.actions().canCancel || !d || d.version !== revision) throw new NotebookError("Draft no longer available");
    this.pendingTools++;
    this.invalidate();
    const epoch = this.epoch;
    const result = this.queue.then(() => {
      if (epoch !== this.epoch) throw new NotebookError("The user moved to another request");
      if (d.status === "saved") throw new NotebookError("Already committed; use a reversal instead");
      d.status = "cancelled"; this.active = d.id;
      this.retireDraftRequests(d.id);
      return this.answer(messages(this.lang()).cancelled(), { cancelledDraft: true, receiptDraft: this.view() });
    }).finally(() => { this.pendingTools--; this.changed(); });
    this.queue = result.catch(() => undefined);
    return result;
  }
}

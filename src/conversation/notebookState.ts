import { decimalPaise, type Command } from "./commands";
import type { DraftView, Reply } from "./controller";
import type { LedgerService } from "../domain/ledgerService";
import type { Lang, Transaction } from "../domain/types";
import { queryLedger } from "../domain/queries";
import { validDate, addDays } from "../domain/dates";
import { ui } from "../i18n/ui";
import { formatINR } from "../domain/money";
import { messages } from "../i18n/messages";

type Draft = {
  id: string; version: number; status: "incomplete" | "review" | "saved" | "cancelled";
  employerId?: string; employerName?: string; earnedPaise?: number; paidPaise?: number;
  date: string; work?: string; recordId?: string; reversal?: boolean;
  duplicateDecision?: "another" | "replace"; duplicateIds?: string[];
  needsDate?: boolean;
  unresolved?: Command["uncertainty"];
};
type Review = { id: string; draftId: string; revision: number; turn: string; at: number; ledger: string };
type Turn = { id: string; text: string; review?: Review };
export type MemoryMessage = { id: string; role: "user" | "assistant"; text: string; interrupted?: boolean; createdAt?: number };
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
  constructor(private ledger: LedgerService, private lang: () => Lang,
    private uuid: () => string = () => crypto.randomUUID(), private now: () => Date = () => new Date()) {
    this.conversationId = this.uuid();
  }
  remember(message: MemoryMessage) {
    const index = this.memory.findIndex(m => m.id === message.id);
    const value = { ...message, text: message.text.slice(0, 2000), createdAt: message.createdAt ?? this.memory[index]?.createdAt ?? this.now().getTime() };
    if (index < 0) this.memory.push(value); else this.memory[index] = value;
    this.memory.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
    const users = this.memory.flatMap((row, i) => row.role === "user" ? [i] : []);
    if (users.length > 20) this.memory = this.memory.slice(users[users.length - 20]);
    this.memory = this.memory.slice(-160);
  }
  history(offset = 0) {
    const rows: MemoryMessage[] = [];
    for (const row of this.memory.slice(offset, offset + 10)) {
      if (new TextEncoder().encode(JSON.stringify([...rows, row])).length > 12000) break;
      rows.push(row);
    }
    return { messages: rows, nextOffset: offset + rows.length < this.memory.length ? offset + rows.length : undefined };
  }
  beginTurn(id: string, text: string, createdAt?: number) {
    if (this.turn?.id === id) {
      if (this.turn.text !== text) throw new NotebookError("Conflicting user turn");
      return;
    }
    this.epoch++;
    // An offer is eligible for exactly the next actual user turn. Queries,
    // corrections, interruptions and subject changes cannot reuse an old yes.
    this.turn = { id, text, review: this.review ? { ...this.review } : undefined };
    this.review = undefined;
    this.remember({ id, role: "user", text, createdAt });
  }
  invalidate() {
    this.epoch++; this.review = undefined; if (this.turn) this.turn.review = undefined;
    const d = this.active ? this.drafts.get(this.active) : undefined;
    if (d?.status === "review") d.status = "incomplete";
    if (this.lastReply && d?.status === "incomplete") this.lastReply = { ...this.lastReply, phase: "CLARIFYING", draft: this.view(), reviewId: undefined };
  }
  reset() {
    this.invalidate(); this.drafts.clear(); this.active = undefined;
    this.memory = []; this.turn = undefined; this.lastReply = undefined;
    this.query = undefined; this.referenceEmployerId = undefined;
  }
  async settle() { this.invalidate(); await this.queue; }
  currentReply(): Reply | undefined {
    if (!this.lastReply) return;
    const draft = this.view();
    return { ...this.lastReply, draft, phase: draft?.status === "saved" ? "COMPLETED" : draft?.status === "cancelled" ? "IDLE"
      : draft?.status === "incomplete" ? "CLARIFYING" : this.lastReply.phase,
      expectsAnswer: draft?.status === "incomplete" || draft?.status === "review" };
  }
  view(): DraftView | undefined {
    const d = this.active ? this.drafts.get(this.active) : undefined;
    return d ? { id: d.id, version: d.version, status: d.status, employerName: d.employerName,
      earnedPaise: d.earnedPaise, paidPaise: d.paidPaise,
      deltaPaise: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0), date: d.date, work: d.work } : undefined;
  }
  async context() {
    const committed = await this.ledger.transactions();
    for (const draft of this.drafts.values()) {
      if (committed.some(t => t.commandId === draft.id)) draft.status = "saved";
    }
    return { conversationId: this.conversationId, today: this.ledger.today(), lang: this.lang(),
      employers: await this.ledger.employers(), draft: this.view(),
      tasks: [...this.drafts.values()].filter(d => !["saved", "cancelled"].includes(d.status)).map(d => ({
        id: d.id, revision: d.version, status: d.status, employerName: d.employerName?.slice(0, 40),
        date: d.date, earnedPaise: d.earnedPaise, paidPaise: d.paidPaise,
      })), query: this.query, referenceEmployerId: this.referenceEmployerId,
      missing: this.active ? this.missing(this.drafts.get(this.active)!) : [],
      turnId: this.turn?.id, offeredReview: this.turn?.review ? {
        id: this.turn.review.id, draftId: this.turn.review.draftId,
        revision: this.turn.review.revision, turn: this.turn.review.turn,
      } : undefined,
      // No transcript is persisted to IndexedDB or sent in ordinary context pages.
    };
  }
  private answer(say = "", extra: Partial<Reply> = {}): Reply {
    const d = this.view();
    return this.lastReply = { say, phase: d?.status === "review" ? "CONFIRMING" : d?.status === "incomplete" ? "CLARIFYING" : "IDLE",
      expectsAnswer: d?.status === "incomplete" || d?.status === "review", draft: d,
      missing: this.active ? this.missing(this.drafts.get(this.active)!) : [], ...extra };
  }
  private missing(d: Draft) {
    return [...(!d.employerName ? ["employer"] : []),
      ...(!d.reversal && d.earnedPaise === undefined && d.paidPaise === undefined ? ["amount_or_kind"] : []),
      ...(d.needsDate ? ["date"] : []), ...(d.unresolved ? [d.unresolved] : []), ...(d.reversal && !d.recordId ? ["record"] : [])];
  }
  private ensure(turnId: string, epoch: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.turn?.id !== turnId || this.epoch !== epoch) throw new NotebookError("Obsolete notebook proposal");
  }
  execute(command: Command, turnId: string, signal?: AbortSignal): Promise<Reply> {
    const epoch = this.epoch;
    const result = this.queue.then(() => {
      this.ensure(turnId, epoch, signal);
      return this.apply(command, turnId, epoch, signal);
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
  private async apply(c: Command, turn: string, epoch: number, signal?: AbortSignal): Promise<Reply> {
    const check = () => this.ensure(turn, epoch, signal);
    const employers = await this.ledger.employers(); check();
    const all = await this.ledger.transactions(); check();
    const m = messages(this.lang());
    if (["query_balance", "generate_statement", "inspect_history"].includes(c.operation)) {
      this.turn!.review = undefined;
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
        const offset = c.offset ?? 0, limit = c.limit ?? 20;
        return this.answer(result.say, { queryResult: result, history: rows.slice(offset, offset + limit), historyOffset: offset,
          historyNextOffset: offset + limit < rows.length ? offset + limit : undefined, historyTruncated: offset + limit < rows.length });
      }
      return this.answer(result.say, { queryResult: result });
    }
    if (c.operation === "request_clarification") {
      this.turn!.review = undefined;
      return this.answer(); // The LLM asks the focused question in the user's language.
    }
    let d = c.draftId ? this.drafts.get(c.draftId) : this.active ? this.drafts.get(this.active) : undefined;
    if (c.operation === "respond_to_review") {
      if (!d || c.draftId !== d.id || c.revision !== d.version) throw new NotebookError("Review no longer matches the draft");
      const offered = this.turn!.review;
      if (!offered || c.reviewId !== offered.id || offered.draftId !== d.id || offered.revision !== d.version ||
        offered.turn === turn || this.now().getTime() - offered.at > 120000 || !c.evidence?.trim() ||
        !this.turn!.text.includes(c.evidence) || c.evidence.trim() !== this.turn!.text.trim())
        throw new NotebookError("A new user response to this exact review is required");
      if (c.decision === "reject") { this.turn!.review = undefined; d.status = "incomplete"; return this.answer(); }
      if (c.decision !== "approve") throw new NotebookError("Resolve the user's review decision first");
      this.turn!.review = undefined; // single-use, even if persistence has an uncertain result
      return this.commit(d, offered, check);
    }
    this.turn!.review = undefined;
    if (c.operation === "resume_entry") {
      if (!d || c.draftId !== d.id || c.revision !== d.version || d.status === "saved") throw new NotebookError("Select the current unfinished draft ID and revision");
      this.active = d.id; d.status = "incomplete"; this.review = undefined;
      return this.answer();
    }
    if (c.operation === "cancel_entry") {
      if (!d || c.draftId !== d.id || c.revision !== d.version || d.status === "saved") throw new NotebookError("Select the current unfinished draft ID and revision");
      d.status = "cancelled"; this.active = d.id; this.review = undefined;
      return this.answer(m.cancelled());
    }
    if (c.operation === "prepare_entry" || c.operation === "reverse_entry") {
      // An existing unfinished task MUST be revised explicitly. A new intention
      // is a separate stable draft; it never overwrites a suspended task.
      if (c.draftId) throw new NotebookError("Use revise_entry for an existing draft");
      if (d && !["saved", "cancelled"].includes(d.status) && !c.newTask)
        throw new NotebookError("An unfinished draft exists. Revise its ID/revision; set newTask only for a genuinely separate intention");
      if ([...this.drafts.values()].filter(x => !["saved", "cancelled"].includes(x.status)).length >= 16)
        throw new NotebookError("Finish or cancel an unfinished draft first");
      d = { id: this.uuid(), version: 1, status: "incomplete", date: c.date ?? this.ledger.today(), reversal: c.operation === "reverse_entry" };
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
    if (c.received !== undefined) d.paidPaise = decimalPaise(c.received);
    if (c.amount !== undefined) throw new NotebookError("Clarify whether the amount was earned or actually received");
    if (c.work !== undefined) d.work = c.work;
    if (c.date !== undefined) d.date = c.date;
    if (c.uncertainty === "date") d.needsDate = true;
    else if (c.date !== undefined) d.needsDate = false;
    if (c.uncertainty && c.uncertainty !== "date") d.unresolved = c.uncertainty;
    else if ([c.employerId, c.employerName, c.earned, c.received, c.date, c.recordId].some(v => v !== undefined)) d.unresolved = undefined;
    if (!validDate(d.date) || d.date > this.ledger.today()) throw new NotebookError("Invalid financial date");
    if (c.recordId) {
      const record = all.find(r => r.id === c.recordId);
      if (!record || record.type === "REVERSAL" || record.type === "CORRECTION" || all.some(r => r.correctsId === record.id && r.type === "REVERSAL"))
        throw new NotebookError("Select a current work or payment record");
      if (d.employerId && d.employerId !== record.employerId) throw new NotebookError("A correction cannot move a record to another employer");
      const e = employers.find(e => e.id === record.employerId)!;
      d.employerId = e.id; d.employerName = e.name; d.recordId = record.id;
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
    if (this.drafts.size > 64) {
      const oldest = [...this.drafts.values()].find(x => x.id !== d!.id && ["saved", "cancelled"].includes(x.status));
      if (oldest) this.drafts.delete(oldest.id);
    }
    if (d.employerId) this.referenceEmployerId = d.employerId;
    if (c.operation !== "review_entry") return this.answer();
    if (this.missing(d).length)
      return this.answer();
    const reversed = new Set(all.filter(r => r.type === "REVERSAL").map(r => r.correctsId));
    const duplicates = all.filter(r => r.employerId === d!.employerId && r.effectiveDate === d!.date && !reversed.has(r.id) &&
      ((r.type === "WORK_LOGGED" && d!.earnedPaise !== undefined) || (r.type === "PAYMENT_RECEIVED" && d!.paidPaise !== undefined)) && r.id !== d!.recordId);
    if (duplicates.length && d.duplicateDecision !== "another") {
      d.duplicateIds = duplicates.map(r => r.id);
      return this.answer("", { history: duplicates.slice(0, 20) });
    }
    d.duplicateIds = duplicates.map(r => r.id);
    d.status = "review";
    this.review = { id: this.uuid(), draftId: d.id, revision: d.version, turn, at: this.now().getTime(), ledger: JSON.stringify(all) };
    const original = d.recordId ? all.find(r => r.id === d!.recordId) : undefined;
    const prefix = original ? `${ui(this.lang())(d.reversal ? "Reversal" : "Correction")}: ${formatINR(original.amountPaise)} (${original.effectiveDate}). ` : "";
    return this.answer(d.reversal ? `${prefix}${d.employerName}. ${ui(this.lang())("Please confirm")}` : prefix + m.confirm({ name: d.employerName,
      earned: d.earnedPaise, paid: d.paidPaise, delta: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0),
      date: d.date, today: this.ledger.today(), yesterday: addDays(this.ledger.today(), -1) }), { reviewId: this.review.id });
  }
  private commit(d: Draft, review: Review, check: () => void): Promise<Reply> {
    return this.ledger.withExclusiveWrite(async () => {
      check();
      const all = await this.ledger.transactions(); check();
      if (JSON.stringify(all) !== review.ledger) throw new NotebookError("The ledger changed. Review the current draft again");
      // Beyond this point writes are intentionally not cancellable. The result
      // must be reconciled by stable command ID, never claimed to be rolled back.
      if (!d.employerId) {
        const employers = await this.ledger.employers(); check();
        const existing = employers.filter(e => e.name.toLocaleLowerCase() === d.employerName!.toLocaleLowerCase());
        if (existing.length > 1) throw new NotebookError("Choose the employer before saving");
        d.employerId = existing[0]?.id ?? (await this.ledger.addEmployer(d.employerName!)).id;
      }
      let saved: Transaction[] = [];
      let alreadySaved = false;
      if (d.reversal) {
        const result = await this.ledger.reverse(d.recordId!, d.id);
        alreadySaved = result.alreadySaved;
        saved = (await this.ledger.transactions()).filter(t => t.commandId === d.id);
      } else {
        const result = await this.ledger.commit({ commandId: d.id, employerId: d.employerId,
          date: d.date, earnedPaise: d.earnedPaise, paidPaise: d.paidPaise, work: d.work,
          reverseIds: d.recordId ? [d.recordId] : undefined });
        saved = result.saved; alreadySaved = result.alreadySaved;
      }
      d.status = "saved"; this.review = undefined; this.referenceEmployerId = d.employerId;
      return this.answer(messages(this.lang()).saved(""), { phase: "COMPLETED", saved, alreadySaved, draft: this.view() });
    });
  }
  async confirmFromUI(id: string, revision: number): Promise<Reply> {
    const d = this.drafts.get(id), offered = this.review;
    if (!d || !offered || offered.draftId !== id || offered.revision !== revision || d.version !== revision || this.now().getTime() - offered.at > 120000)
      throw new NotebookError("Review this draft again before saving");
    this.invalidate();
    const epoch = this.epoch;
    const result = this.queue.then(() => this.commit(d, offered, () => { if (epoch !== this.epoch) throw new NotebookError("Draft changed"); }));
    this.queue = result.catch(() => undefined);
    return result;
  }
  async cancelFromUI(id: string, revision: number): Promise<Reply> {
    const d = this.drafts.get(id);
    if (!d || d.version !== revision || d.status === "saved") throw new NotebookError("Draft no longer available");
    this.invalidate();
    const epoch = this.epoch;
    const result = this.queue.then(() => {
      if (epoch !== this.epoch) throw new NotebookError("The user moved to another request");
      if (d.status === "saved") throw new NotebookError("Already committed; use a reversal instead");
      d.status = "cancelled"; this.active = d.id;
      return this.answer(messages(this.lang()).cancelled());
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
}

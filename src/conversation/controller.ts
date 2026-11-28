import { addDays } from "../domain/dates";
import { columnsOf, indexById, summarize } from "../domain/ledger";
import type { LedgerService } from "../domain/ledgerService";
import {
  displayName,
  type BalanceKind,
  type Employer,
  type Lang,
  type Transaction,
} from "../domain/types";
import { messages, type DraftFacts } from "../i18n/messages";
import {
  capitalise,
  pickCandidate,
  type EmployerResolution,
} from "../nlu/employers";
import {
  classifyDuplicate,
  classifyKind,
  type IntentResolver,
  type Parsed,
} from "../nlu/parser";

export type Phase =
  | "IDLE"
  | "LISTENING"
  | "PROCESSING"
  | "CLARIFYING"
  | "REVIEWING"
  | "CONFIRMING"
  | "SAVING"
  | "COMPLETED"
  | "ERROR";

interface Draft {
  commandId: string;
  employer?: Employer;
  earnedPaise?: number;
  paidPaise?: number;
  neutralPaise?: number;
  work?: string;
  date: string;
  needsDate?: boolean;
  dupChecked: boolean;
  reverseIds?: string[];
  version: number;
}
type Pending =
  | { type: "ADD_EMPLOYER"; name: string }
  | { type: "PICK_EMPLOYER"; candidates: Employer[] }
  | { type: "EMPLOYER_NAME" }
  | { type: "DATE" }
  | { type: "AMOUNT_KIND" }
  | { type: "AMOUNT" }
  | { type: "WHAT_CHANGE" }
  | { type: "DUPLICATE"; ids: string[] };

export interface DraftView {
  employerName?: string;
  earnedPaise?: number;
  paidPaise?: number;
  deltaPaise: number;
  date: string;
  work?: string;
  version: number;
}
export interface Reply {
  ignored?: boolean;
  say: string;
  phase: Phase;
  expectsAnswer: boolean;
  draft?: DraftView;
  saved?: Transaction[];
  alreadySaved?: boolean;
  navigate?: { screen: "statement"; employerId?: string };
  balances?: {
    employerId: string;
    name: string;
    balancePaise: number;
    kind: BalanceKind;
  }[];
}

export interface ControllerDeps {
  ledger: LedgerService;
  resolver: IntentResolver;
  getLang: () => Lang;
  now?: () => Date;
  newId?: () => string;
}

/** Conversation state machine. Money logic lives in LedgerService; this only decides what to ask and when to save. */
export class ConversationController {
  phase: Phase = "IDLE";
  private draft: Draft | null = null;
  private pending: Pending | null = null;
  private busy = false;
  private lastSay = "";
  private confirmationOfferedAt = 0;
  private time() {
    return (this.d.now?.() ?? new Date()).getTime();
  }
  constructor(private d: ControllerDeps) {}

  private m() {
    return messages(this.d.getLang());
  }
  private today() {
    return this.d.ledger.today();
  }
  private id() {
    return (this.d.newId ?? (() => crypto.randomUUID()))();
  }

  beginListening() {
    if (!this.busy) this.phase = "LISTENING";
  }
  endListening() {
    if (this.phase === "LISTENING")
      this.phase = this.pending
        ? "CLARIFYING"
        : this.draft
          ? "CONFIRMING"
          : "IDLE";
  }
  hasDraft() {
    return !!this.draft || !!this.pending;
  }
  /** Reconstruct a prompt without changing draft facts or saving. */
  reviewCurrent(): Reply | null {
    if (this.busy || !this.draft) return null;
    const m = this.m(),
      p = this.pending;
    this.phase = p ? "CLARIFYING" : "CONFIRMING";
    this.confirmationOfferedAt = this.time();
    if (!p) return this.reply(m.confirm(this.facts()));
    return this.reply(this.pendingPrompt(p));
  }
  private pendingPrompt(p: Pending): string {
    const m = this.m(),
      d = this.draft!;
    switch (p.type) {
      case "ADD_EMPLOYER":
        return m.askAdd(p.name);
      case "PICK_EMPLOYER":
        return m.askPick(p.candidates.map(displayName));
      case "EMPLOYER_NAME":
        return m.askEmployer();
      case "DATE":
        return this.askDate();
      case "AMOUNT_KIND":
        return m.askKind(d.neutralPaise!);
      case "AMOUNT":
        return m.askAmount();
      case "WHAT_CHANGE":
        return m.askChange();
      case "DUPLICATE":
        return m.duplicate(this.dupAmount(), d.employer!.name, d.date);
    }
  }
  /** Only genuinely short questions get the faster speech endpoint. */
  listeningMode(): "short" | "long" {
    return this.pending?.type === "ADD_EMPLOYER" ||
      (!this.pending && this.phase === "CONFIRMING")
      ? "short"
      : "long";
  }

  cancel(): Reply {
    this.draft = null;
    this.pending = null;
    this.phase = "IDLE";
    return this.reply(this.m().cancelled());
  }

  async handle(text: string): Promise<Reply> {
    if (this.busy)
      return {
        ignored: true,
        say: "",
        phase: this.phase,
        expectsAnswer: false,
      };
    this.busy = true;
    this.phase = "PROCESSING";
    try {
      const employers = await this.d.ledger.employers();
      const parsed = await this.d.resolver.resolve(text, {
        employers,
        today: this.today(),
        hasDraft: this.hasDraft(),
      });
      if (parsed.invalidAmount) {
        // An attempted correction invalidates the previous confirmation offer.
        if (this.draft && !this.pending) this.pending = { type: "WHAT_CHANGE" };
        this.phase = this.pending ? "CLARIFYING" : "IDLE";
        return this.reply(this.m().invalidAmount());
      }
      if (
        parsed.intent === "QUERY_BALANCE" ||
        parsed.intent === "GENERATE_STATEMENT"
      ) {
        const r = await this.answerQuery(parsed, employers);
        if (this.hasDraft()) {
          this.phase = this.pending ? "CLARIFYING" : "CONFIRMING";
          return this.reply(r.say, { ...r, phase: this.phase });
        }
        return r;
      }
      if (this.pending) return await this.handlePending(parsed, text);
      if (this.draft) return await this.handleDraft(parsed);
      return await this.handleNew(parsed);
    } catch (e) {
      console.error(e);
      this.phase = "ERROR";
      return this.reply(this.m().error());
    } finally {
      this.busy = false;
    }
  }

  // ---------- new command ----------
  private async handleNew(p: Parsed): Promise<Reply> {
    const m = this.m();
    switch (p.intent) {
      case "LOG_WORK":
      case "LOG_PAYMENT":
        return this.startDraft(p);
      case "CLARIFY":
        if (p.negatedPayment) {
          this.phase = "IDLE";
          return this.reply(m.negated());
        }
        return this.startDraft(p);
      case "REPEAT":
        this.phase = "IDLE";
        return this.reply(this.lastSay || m.nothing());
      case "CANCEL":
        this.phase = "IDLE";
        return this.reply(m.cancelled());
      case "CONFIRM":
      case "CORRECT":
        this.phase = "IDLE";
        return this.reply(m.nothing());
      default:
        this.phase = "IDLE";
        return this.reply(m.unknown());
    }
  }

  private async startDraft(p: Parsed): Promise<Reply> {
    if (p.extraAmounts) {
      this.phase = "IDLE";
      return this.reply(this.m().extra());
    }
    this.draft = {
      commandId: this.id(),
      earnedPaise: p.earnedPaise,
      paidPaise: p.paidPaise,
      neutralPaise: p.neutralPaise,
      work: p.work,
      date: p.date ?? this.today(),
      needsDate: p.ambiguousDate,
      dupChecked: false,
      version: 1,
    };
    return this.applyEmployer(p.employer);
  }

  private async applyEmployer(res: EmployerResolution): Promise<Reply> {
    const m = this.m();
    if (res.status === "match") {
      this.draft!.employer = res.employer;
      return this.advance();
    }
    if (res.status === "unknown") {
      this.pending = { type: "ADD_EMPLOYER", name: res.name };
      this.phase = "CLARIFYING";
      return this.reply(m.askAdd(res.name));
    }
    if (res.status === "ambiguous") {
      this.pending = { type: "PICK_EMPLOYER", candidates: res.candidates };
      this.phase = "CLARIFYING";
      return this.reply(m.askPick(res.candidates.map(displayName)));
    }
    return this.advance();
  }

  /** Decides the next question, or moves to CONFIRMING when everything is known. */
  private askDate(): string {
    const lang = this.d.getLang();
    if (lang === "te-IN") return "పని లేదా చెల్లింపు ఇవాళ జరిగిందా, నిన్న జరిగిందా?";
    if (lang === "hi-IN") return "किस दिन की बात है? आज या बीता हुआ कल?";
    return "Was this today or yesterday?";
  }

  private async advance(): Promise<Reply> {
    const d = this.draft!;
    const m = this.m();
    this.pending = null;
    if (!d.employer) {
      this.pending = { type: "EMPLOYER_NAME" };
      this.phase = "CLARIFYING";
      return this.reply(m.askEmployer());
    }
    if (d.neutralPaise !== undefined) {
      this.pending = { type: "AMOUNT_KIND" };
      this.phase = "CLARIFYING";
      return this.reply(m.askKind(d.neutralPaise));
    }
    if (d.earnedPaise === undefined && d.paidPaise === undefined) {
      this.pending = { type: "AMOUNT" };
      this.phase = "CLARIFYING";
      return this.reply(m.askAmount());
    }
    if (d.needsDate) {
      this.pending = { type: "DATE" };
      this.phase = "CLARIFYING";
      return this.reply(this.askDate());
    }
    this.phase = "CONFIRMING";
    this.confirmationOfferedAt = this.time();
    return this.reply(m.confirm(this.facts()));
  }

  private facts(): DraftFacts {
    const d = this.draft!;
    return {
      name: d.employer!.name,
      earned: d.earnedPaise,
      paid: d.paidPaise,
      delta: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0),
      date: d.date,
      today: this.today(),
      yesterday: addDays(this.today(), -1),
    };
  }

  // ---------- pending question answers ----------
  private async handlePending(p: Parsed, raw: string): Promise<Reply> {
    const m = this.m();
    const pend = this.pending!;
    const d = this.draft!;
    if (p.intent === "CANCEL") return this.cancel();
    if (p.intent === "REPEAT") {
      this.phase = "CLARIFYING";
      return this.reply(this.pendingPrompt(pend));
    }
    if (p.negatedPayment || p.extraAmounts)
      return this.reply(p.negatedPayment ? m.negated() : m.extra());
    switch (pend.type) {
      case "ADD_EMPLOYER":
        if (p.yes && !p.no) {
          d.employer = await this.d.ledger.addEmployer(pend.name);
          return this.advance();
        }
        if (p.no) {
          this.pending = { type: "EMPLOYER_NAME" };
          return this.reply(m.askEmployer());
        }
        return this.reply(m.askAdd(pend.name));
      case "PICK_EMPLOYER": {
        const e = pickCandidate(raw, pend.candidates);
        if (e) {
          d.employer = e;
          return this.advance();
        }
        return this.reply(m.askPick(pend.candidates.map(displayName)));
      }
      case "EMPLOYER_NAME":
        if (p.employer.status === "none") return this.reply(m.askEmployer());
        return this.applyEmployer(p.employer);
      case "DATE":
        if (!p.date) return this.reply(this.askDate());
        d.date = p.date;
        d.needsDate = false;
        d.version++;
        return this.advance();
      case "AMOUNT_KIND": {
        const k = classifyKind(raw);
        if (!k) return this.reply(m.askKind(d.neutralPaise!));
        if (k === "PAID") d.paidPaise = d.neutralPaise;
        else d.earnedPaise = d.neutralPaise;
        d.neutralPaise = undefined;
        return this.advance();
      }
      case "AMOUNT":
        if (p.earnedPaise !== undefined) d.earnedPaise = p.earnedPaise;
        if (p.paidPaise !== undefined) d.paidPaise = p.paidPaise;
        if (p.neutralPaise !== undefined) d.neutralPaise = p.neutralPaise;
        return this.advance();
      case "WHAT_CHANGE":
        if (p.intent !== "CORRECT") return this.reply(m.askChange());
        return this.applyCorrection(p);
      case "DUPLICATE": {
        const c = classifyDuplicate(raw);
        if (c === "SAME") {
          this.draft = null;
          this.pending = null;
          this.phase = "IDLE";
          return this.reply(m.dupSkipped());
        }
        if (c === "ANOTHER") {
          d.dupChecked = true;
          this.pending = null;
          return this.commit();
        }
        if (c === "CORRECT") {
          d.dupChecked = true;
          d.reverseIds = [pend.ids[0]];
          d.version++;
          this.pending = null;
          return this.advance();
        }
        return this.reply(
          m.duplicate(this.dupAmount(), d.employer!.name, d.date),
        );
      }
    }
  }

  // ---------- draft review ----------
  private async handleDraft(p: Parsed): Promise<Reply> {
    if (p.negatedPayment) return this.reply(this.m().negated());
    switch (p.intent) {
      case "CONFIRM":
        return this.commit();
      case "CANCEL":
        return this.cancel();
      case "REPEAT":
        return this.reply(this.m().confirm(this.facts()));
      case "CORRECT":
        return this.applyCorrection(p);
      default:
        return this.reply(this.m().unknown());
    }
  }

  /** Every correction bumps the version and re-asks: an earlier "yes" can never carry over. */
  private async applyCorrection(p: Parsed): Promise<Reply> {
    const d = this.draft!;
    if (p.extraAmounts) return this.reply(this.m().extra());
    let changed = false;
    if (p.earnedPaise !== undefined) {
      d.earnedPaise = p.earnedPaise;
      changed = true;
    }
    if (p.paidPaise !== undefined) {
      d.paidPaise = p.paidPaise;
      changed = true;
    }
    if (p.neutralPaise !== undefined) {
      if (d.earnedPaise !== undefined && d.paidPaise === undefined)
        d.earnedPaise = p.neutralPaise;
      else if (d.paidPaise !== undefined && d.earnedPaise === undefined)
        d.paidPaise = p.neutralPaise;
      else d.neutralPaise = p.neutralPaise;
      changed = true;
    }
    if (p.ambiguousDate) {
      d.needsDate = true;
      changed = true;
    }
    if (p.date) {
      d.date = p.date;
      d.needsDate = false;
      changed = true;
    }
    if (p.work) {
      d.work = p.work;
      changed = true;
    }
    d.version++;
    d.dupChecked = false;
    d.reverseIds = undefined;
    if (p.employer.status !== "none") {
      if (p.employer.status === "match") d.employer = p.employer.employer;
      else {
        d.employer = undefined;
      }
      if (p.employer.status !== "match") return this.applyEmployer(p.employer);
      changed = true;
    }
    if (!changed) {
      this.pending = { type: "WHAT_CHANGE" };
      this.phase = "CLARIFYING";
      return this.reply(this.m().askChange());
    }
    return this.advance();
  }

  private dupAmount() {
    const d = this.draft!;
    return d.earnedPaise ?? d.paidPaise ?? 0;
  }

  private commit(): Promise<Reply> {
    return this.d.ledger.withExclusiveWrite(() => this.commitConfirmed());
  }

  private async commitConfirmed(): Promise<Reply> {
    const d = this.draft!;
    const m = this.m();
    if (this.time() - this.confirmationOfferedAt > 120000)
      return this.advance(); // re-read stale drafts before accepting a new yes
    if (!d.employer) return this.advance();
    if (!d.dupChecked) {
      const dups: Transaction[] = [];
      if (d.earnedPaise !== undefined)
        dups.push(
          ...(await this.d.ledger.findDuplicates({
            employerId: d.employer.id,
            type: "WORK_LOGGED",
            amountPaise: d.earnedPaise,
            effectiveDate: d.date,
          })),
        );
      if (d.paidPaise !== undefined)
        dups.push(
          ...(await this.d.ledger.findDuplicates({
            employerId: d.employer.id,
            type: "PAYMENT_RECEIVED",
            amountPaise: d.paidPaise,
            effectiveDate: d.date,
          })),
        );
      if (dups.length) {
        this.pending = { type: "DUPLICATE", ids: dups.map((t) => t.id) };
        this.phase = "CLARIFYING";
        return this.reply(
          m.duplicate(dups[0].amountPaise, d.employer.name, d.date),
        );
      }
    }
    this.phase = "SAVING";
    const res = await this.d.ledger.commit({
      commandId: d.commandId,
      employerId: d.employer.id,
      date: d.date,
      earnedPaise: d.earnedPaise,
      paidPaise: d.paidPaise,
      work: d.work,
      reverseIds: d.reverseIds,
    });
    const sum = await this.d.ledger.summary({ employerId: d.employer.id });
    this.draft = null;
    this.pending = null;
    this.phase = "COMPLETED";
    return this.reply(m.saved(m.explain(d.employer.name, sum)), {
      saved: res.saved,
      alreadySaved: res.alreadySaved,
      draft: undefined,
    });
  }

  // ---------- read-only queries ----------
  private async answerQuery(p: Parsed, employers: Employer[]): Promise<Reply> {
    const m = this.m();
    const txs = await this.d.ledger.transactions();
    this.phase = "REVIEWING";
    if (p.ambiguousDate) return this.reply(this.askDate());
    if (p.intent === "GENERATE_STATEMENT") {
      const e =
        p.employer.status === "match"
          ? p.employer.employer
          : p.employer.status === "none" && employers.length === 1
            ? employers[0]
            : undefined;
      if (p.employer.status === "ambiguous")
        return this.reply(m.askPick(p.employer.candidates.map(displayName)));
      if (p.employer.status === "unknown") return this.reply(m.askEmployer());
      return this.reply(e ? m.statementReady(e.name) : m.askEmployer(), {
        navigate: { screen: "statement", employerId: e?.id },
      });
    }
    if (p.employer.status === "ambiguous")
      return this.reply(m.askPick(p.employer.candidates.map(displayName)));
    if (p.employer.status === "unknown") return this.reply(m.askEmployer());
    if (p.week) {
      const from = addDays(this.today(), -6);
      const byId = indexById(txs);
      const eid =
        p.employer.status === "match" ? p.employer.employer.id : undefined;
      const earned = txs
        .filter(
          (t) =>
            (!eid || t.employerId === eid) &&
            t.effectiveDate >= from &&
            t.effectiveDate <= this.today(),
        )
        .reduce((s, t) => s + columnsOf(t, byId).earned, 0);
      return this.reply(m.weekEarned(earned));
    }
    if (p.employer.status === "match") {
      const e = p.employer.employer;
      const s = summarize(txs, { employerId: e.id, to: p.date });
      return this.reply(m.explain(e.name, s), {
        balances: [
          {
            employerId: e.id,
            name: displayName(e),
            balancePaise: s.balancePaise,
            kind: s.kind,
          },
        ],
      });
    }
    if (!employers.length || !txs.length) return this.reply(m.none());
    const rows = employers.map((e) => ({
      e,
      s: summarize(txs, { employerId: e.id, to: p.date }),
    }));
    const owing = rows.filter((r) => r.s.kind === "OUTSTANDING");
    const total = owing.reduce((a, r) => a + r.s.balancePaise, 0);
    const balances = rows.map((r) => ({
      employerId: r.e.id,
      name: displayName(r.e),
      balancePaise: r.s.balancePaise,
      kind: r.s.kind,
    }));
    return this.reply(
      owing.length
        ? m.totalOwed(
            total,
            owing.map((r) => r.e.name),
          )
        : m.allSettled(),
      { balances },
    );
  }

  // ---------- helpers ----------
  private view(): DraftView | undefined {
    const d = this.draft;
    if (!d) return undefined;
    return {
      employerName: d.employer ? displayName(d.employer) : undefined,
      earnedPaise: d.earnedPaise,
      paidPaise: d.paidPaise,
      deltaPaise: (d.earnedPaise ?? 0) - (d.paidPaise ?? 0),
      date: d.date,
      work: d.work,
      version: d.version,
    };
  }
  private reply(say: string, extra: Partial<Reply> = {}): Reply {
    this.lastSay = say || this.lastSay;
    return {
      say,
      phase: this.phase,
      expectsAnswer: !!this.pending || this.phase === "CONFIRMING",
      draft: this.view(),
      ...extra,
    };
  }
}

export { capitalise };

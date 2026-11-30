import { NotebookState } from "./notebookState";
import type { ReviewView } from "./lifecycle";
import { queryLedger } from "../domain/queries";
import type { LedgerQuery } from "../nlu/queries";
import { ui } from "../i18n/ui";
import { formatINR } from "../domain/money";
import { isStandaloneApproval, norm } from "../nlu/text";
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
  type ParseContext,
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
  newEmployer?: boolean;
  earnedPaise?: number;
  paidPaise?: number;
  neutralPaise?: number;
  work?: string;
  date: string;
  needsDate?: boolean;
  reviewedIds?: string[];
  corrections?: Transaction[];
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
  | { type: "DUPLICATE"; records: Transaction[] }
  | { type: "PICK_RECORD"; records: Transaction[] };

export interface DraftView {
  unclassifiedPaise?: number;
  originTurnId?: string;
  operation?: "entry" | "correction" | "reversal";
  original?: { id: string; amountPaise: number; date: string; type: Transaction["type"]; employerName: string };
  id?: string;
  status?: "incomplete" | "review" | "saving" | "saved" | "cancelled" | "uncertain";
  employerName?: string;
  earnedPaise?: number;
  paidPaise?: number;
  deltaPaise: number;
  date: string;
  earnedDate?: string;
  receivedDate?: string;
  work?: string;
  version: number;
}
export interface Reply {
  turnId?: string;
  localReviewId?: string;
  cancelledDraft?: boolean;
  receiptDraft?: DraftView;
  actions?: import("./lifecycle").DraftActions;
  review?: ReviewView;
  reviewId?: string;
  history?: Transaction[];
  historyTruncated?: boolean;
  historyOffset?: number;
  historyNextOffset?: number;
  missing?: string[];
  ignored?: boolean;
  say: string;
  phase: Phase;
  expectsAnswer: boolean;
  draft?: DraftView;
  saved?: Transaction[];
  alreadySaved?: boolean;
  navigate?: {
    screen: "statement";
    employerId?: string;
    period?: { from?: string; to?: string };
  };
  queryResult?: ReturnType<typeof queryLedger>;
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
  private lastQuery?: LedgerQuery;
  private confirmationOfferedAt = 0;
  private localReviewId?: string;
  private time() {
    return (this.d.now?.() ?? new Date()).getTime();
  }
  private onlineState?: NotebookState;
  get online(): NotebookState {
    return this.onlineState ??= new NotebookState(this.d.ledger, this.d.getLang, this.d.newId, this.d.now);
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
    return this.busy ? null : this.reviewDraft();
  }
  private reviewDraft(): Reply | null {
    if (!this.draft) return null;
    const p = this.pending;
    if (!p) return this.offerFinancialReview();
    this.localReviewId = undefined;
    this.phase = "CLARIFYING";
    if (p.type === "ADD_EMPLOYER") return this.offerLocalReview(this.pendingPrompt(p));
    return this.reply(this.pendingPrompt(p));
  }
  private offerLocalReview(say: string): Reply {
    this.localReviewId = crypto.randomUUID();
    return this.reply(say, { localReviewId: this.localReviewId });
  }
  private offerFinancialReview(): Reply {
    this.phase = "CONFIRMING";
    this.confirmationOfferedAt = this.time();
    return this.offerLocalReview(this.correctionReadback() + this.m().confirm(this.facts()));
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
        return this.existingPrompt(p.records);
      case "PICK_RECORD":
        return this.recordPrompt(p.records);
    }
  }
  /** Only genuinely short questions get the faster speech endpoint. */
  listeningMode(): "short" | "long" {
    return this.pending?.type === "ADD_EMPLOYER" ||
      (!this.pending && this.phase === "CONFIRMING")
      ? "short"
      : "long";
  }

  cancel(say = this.m().cancelled()): Reply {
    const cancelledDraft = this.draft !== null;
    const receiptDraft = this.view();
    this.draft = null;
    this.pending = null;
    this.localReviewId = undefined;
    this.phase = "IDLE";
    return this.reply(say, { cancelledDraft, receiptDraft });
  }

  private context(employers: Employer[], signal?: AbortSignal): ParseContext {
    return {
      employers,
      query: this.lastQuery,
      today: this.today(),
      hasDraft: this.hasDraft(),
      lang: this.d.getLang(),
      pending: this.pending?.type,
      draft: this.draft
        ? {
            employerId: this.draft.employer?.id,
            earnedPaise: this.draft.earnedPaise,
            paidPaise: this.draft.paidPaise,
            date: this.draft.date,
            version: this.draft.version,
          }
        : undefined,
      signal,
    };
  }
  async conversationContext() {
    const context = this.context(await this.d.ledger.employers());
    return { ...context, pending: this.pending?.type, phase: this.phase };
  }
  invalidateConfirmation() {
    if (this.draft) {
      this.pending = { type: "WHAT_CHANGE" };
      this.confirmationOfferedAt = 0;
      this.localReviewId = undefined;
      this.phase = "CLARIFYING";
    }
  }
  /** Explicit offline compatibility only. Online turns use NotebookState. */
  async handle(
    text: string,
    signal?: AbortSignal,
    localApproval?: { heardReviewId?: string | null },
  ): Promise<Reply> {
    if (this.busy)
      return {
        ignored: true,
        say: "",
        phase: this.phase,
        expectsAnswer: false,
      };
    this.busy = true;
    this.phase = "PROCESSING";
    // Approval belongs to the immediately preceding review, not any earlier draft
    // or to the last thing the assistant happened to say.
    const offeredReviewId = this.localReviewId;
    this.localReviewId = undefined;
    try {
      const employers = await this.d.ledger.employers();
      const context = this.context(employers, signal);
      const parsed = await this.d.resolver.resolve(text, context);
      signal?.throwIfAborted();
      const confirming = parsed.intent === "CONFIRM" ||
        (this.pending?.type === "ADD_EMPLOYER" && parsed.yes && !parsed.no);
      if (this.draft && confirming && !isStandaloneApproval(text))
        return this.reviewDraft() ?? this.reply(this.m().unknown());
      if (!confirming) this.confirmationOfferedAt = 0;
      if (localApproval && this.draft && confirming &&
          (!offeredReviewId || !isStandaloneApproval(text) ||
            (localApproval.heardReviewId !== undefined && localApproval.heardReviewId !== offeredReviewId))) {
        // Re-present the pending question or review before honoring a spoken yes.
        return this.reviewDraft() ?? this.reply(this.m().unknown());
      }
      if (parsed.negatedPayment) return await this.denyPayment(parsed);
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
          // A yes to a new clarification must not approve an older financial draft.
          if (
            !this.pending &&
            (parsed.ambiguousDate ||
              parsed.employer.status === "unknown" ||
              (parsed.employer.status === "ambiguous" &&
                !parsed.query?.employerIds?.length))
          ) {
            this.pending = { type: "WHAT_CHANGE" };
          }
          this.phase = this.pending ? "CLARIFYING" : "CONFIRMING";
          return this.reply(r.say, { ...r, phase: this.phase });
        }
        return r;
      }
      if (this.draft && this.pending && ["EMPLOYER_NAME", "PICK_EMPLOYER", "ADD_EMPLOYER"].includes(this.pending.type) &&
        !["CONFIRM", "CANCEL", "REPEAT"].includes(parsed.intent)) {
        const d = this.draft;
        const before = JSON.stringify([d.earnedPaise, d.paidPaise, d.date, d.work]);
        if (parsed.earnedPaise !== undefined) d.earnedPaise = parsed.earnedPaise;
        if (parsed.paidPaise !== undefined) d.paidPaise = parsed.paidPaise;
        if (parsed.date) { d.date = parsed.date; d.needsDate = false; }
        if (parsed.work) d.work = parsed.work;
        if (before !== JSON.stringify([d.earnedPaise, d.paidPaise, d.date, d.work])) {
          d.version++; this.confirmationOfferedAt = 0;
        }
      }
      if (this.pending) return await this.handlePending(parsed, text);
      if (this.draft) return await this.handleDraft(parsed);
      return await this.handleNew(parsed);
    } catch (e) {
      if (signal?.aborted)
        return {
          ignored: true,
          say: "",
          phase: this.phase,
          expectsAnswer: false,
        };
      console.error(e);
      this.phase = "ERROR";
      return this.reply(this.m().error());
    } finally {
      this.busy = false;
    }
  }

  private async denyPayment(p: Parsed): Promise<Reply> {
    const d = this.draft;
    const m = this.m();
    this.confirmationOfferedAt = 0;
    if (!d) {
      this.phase = "IDLE";
      return this.reply(m.negated());
    }
    if (
      d.paidPaise === undefined ||
      (p.neutralPaise !== undefined && p.neutralPaise !== d.paidPaise)
    ) {
      this.pending ??= { type: "WHAT_CHANGE" };
      this.phase = "CLARIFYING";
      return this.reply(`${m.negated()} ${this.pendingPrompt(this.pending)}`);
    }

    d.paidPaise = undefined;
    d.version++;
    d.reviewedIds = undefined;
    d.corrections = undefined;
    d.reverseIds = undefined;
    if (d.earnedPaise === undefined && d.neutralPaise === undefined)
      return this.cancel(m.negated());
    const review = await this.advance();
    return this.reply(`${m.negated()} ${review.say}`, { localReviewId: review.localReviewId });
  }

  // ---------- new command ----------
  private async handleNew(p: Parsed): Promise<Reply> {
    const m = this.m();
    switch (p.intent) {
      case "LOG_WORK":
      case "LOG_PAYMENT":
        this.lastQuery = undefined;
        return this.startDraft(p);
      case "CLARIFY":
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
      version: 1,
    };
    return this.applyEmployer(p.employer);
  }

  private async applyEmployer(res: EmployerResolution): Promise<Reply> {
    const m = this.m();
    if (res.status === "match") {
      this.draft!.employer = res.employer;
      this.draft!.newEmployer = false;
      return this.advance();
    }
    if (res.status === "unknown") {
      // A proposed employer is part of the one financial review, not a write.
      this.draft!.employer = { id: `employer:${this.draft!.commandId}`, name: res.name, aliases: [] };
      this.draft!.newEmployer = true;
      return this.advance();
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
    return this.offerFinancialReview();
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
      if (pend.type === "ADD_EMPLOYER") return this.offerLocalReview(this.pendingPrompt(pend));
      return this.reply(this.pendingPrompt(pend));
    }
    if (p.extraAmounts) {
      this.phase = "CLARIFYING";
      return this.reply(m.extra());
    }
    switch (pend.type) {
      case "ADD_EMPLOYER":
        if (p.yes && !p.no) {
          d.employer = { id: `employer:${d.commandId}`, name: pend.name, aliases: [] };
          d.newEmployer = true;
          return this.advance();
        }
        if (p.no) {
          this.pending = { type: "EMPLOYER_NAME" };
          return this.reply(m.askEmployer());
        }
        return this.offerLocalReview(m.askAdd(pend.name));
      case "PICK_EMPLOYER": {
        const e = pickCandidate(raw, pend.candidates);
        if (e) {
          d.employer = e;
          d.newEmployer = false;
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
        if (p.intent === "CORRECT") return this.applyCorrection(p);
        this.phase = "CLARIFYING";
        return this.reply(m.askChange());
      case "DUPLICATE": {
        const choice = classifyDuplicate(raw);
        if (choice === "SAME" && this.hasExactDuplicate(pend.records)) {
          const field =
            pend.records[0].type === "WORK_LOGGED"
              ? "earnedPaise"
              : "paidPaise";
          d[field] = undefined;
          d.reviewedIds = [
            ...(d.reviewedIds ?? []),
            ...pend.records.map((r) => r.id),
          ];
          this.pending = null;
          if (d.earnedPaise === undefined && d.paidPaise === undefined)
            return this.cancel(m.dupSkipped());
          return this.advance();
        }
        if (choice === "ANOTHER") {
          d.reviewedIds = [
            ...(d.reviewedIds ?? []),
            ...pend.records.map((r) => r.id),
          ];
          this.pending = null;
          return this.advance();
        }
        if (choice === "CORRECT") {
          if (pend.records.length === 1)
            return this.chooseCorrection(pend.records[0], pend.records);
          this.pending = { type: "PICK_RECORD", records: pend.records };
          this.phase = "CLARIFYING";
          return this.reply(this.recordPrompt(pend.records));
        }
        this.phase = "CLARIFYING";
        return this.reply(this.existingPrompt(pend.records));
      }
      case "PICK_RECORD": {
        const input = norm(raw).replace(/[.!?]+$/, "");
        const ordinal = ["first", "second", "third", "fourth", "fifth"].indexOf(
          input,
        );
        const index = /^\d+$/.test(input)
          ? Number(input) - 1
          : ordinal >= 0
            ? ordinal
            : (p.neutralPaise ?? 0) / 100 - 1;
        const selected = pend.records[index];
        if (selected) return this.chooseCorrection(selected, pend.records);
        this.phase = "CLARIFYING";
        return this.reply(this.recordPrompt(pend.records));
      }
    }
  }

  // ---------- draft review ----------
  private async handleDraft(p: Parsed): Promise<Reply> {
    switch (p.intent) {
      case "CONFIRM":
        return this.commit();
      case "CANCEL":
        return this.cancel();
      case "REPEAT":
        return this.offerFinancialReview();
      case "CORRECT":
      case "CLARIFY":
        return this.applyCorrection(p);
      default:
        return this.reply(this.m().unknown());
    }
  }

  /** Every correction bumps the version and re-asks: an earlier "yes" can never carry over. */
  private async applyCorrection(p: Parsed): Promise<Reply> {
    const d = this.draft!;
    if (p.extraAmounts || p.intent === "CLARIFY") {
      this.pending = { type: "WHAT_CHANGE" };
      this.phase = "CLARIFYING";
      this.confirmationOfferedAt = 0;
      return this.reply(this.m().extra());
    }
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
    d.reviewedIds = [];
    d.corrections = [];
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

  private hasExactDuplicate(records: Transaction[]): boolean {
    const d = this.draft!;
    const amount =
      records[0].type === "WORK_LOGGED" ? d.earnedPaise : d.paidPaise;
    return records.some((record) => record.amountPaise === amount);
  }

  private existingPrompt(records: Transaction[]): string {
    const lang = this.d.getLang(),
      t = ui(lang),
      d = this.draft!;
    const list = records
      .map((r, i) => `${i + 1}: ${formatINR(r.amountPaise)}`)
      .join("; ");
    const kind = t(records[0].type === "WORK_LOGGED" ? "Earned" : "Received");
    const exact = this.hasExactDuplicate(records);
    const question =
      lang === "te-IN"
        ? `కొత్త నమోదు కోసం another, సవరించడానికి correct${exact ? ", ఇదే నమోదు అయితే same" : ""}, లేదా cancel చెప్పండి. yes సరిపోదు.`
        : lang === "hi-IN"
          ? `नई प्रविष्टि के लिए another, सुधार के लिए correct${exact ? ", यही पुरानी हो तो same" : ""}, या cancel कहें। yes से चयन नहीं होगा।`
          : `Say another to add, correct to replace a record${exact ? ", same if already recorded" : ""}, or cancel. A yes does not select an option.`;
    return `${d.employer!.name}, ${d.date}. ${kind}: ${list}. ${question}`;
  }
  private recordPrompt(records: Transaction[]): string {
    const lang = this.d.getLang();
    const prompt =
      lang === "te-IN"
        ? "సవరించాల్సిన నమోదు సంఖ్య చెప్పండి లేదా టైప్ చేయండి:"
        : lang === "hi-IN"
          ? "सुधारने वाली प्रविष्टि की संख्या बोलें या लिखें:"
          : "Say or type the number of the record to correct:";
    return `${prompt} ${records.map((r, i) => `${i + 1}: ${formatINR(r.amountPaise)} (${r.createdAt})`).join("; ")}`;
  }
  private chooseCorrection(
    record: Transaction,
    records: Transaction[],
  ): Promise<Reply> {
    const d = this.draft!;
    d.reverseIds = [...(d.reverseIds ?? []), record.id];
    d.corrections = [...(d.corrections ?? []), record];
    d.reviewedIds = [...(d.reviewedIds ?? []), ...records.map((r) => r.id)];
    this.pending = null;
    d.version++;
    return this.advance();
  }
  private correctionReadback(): string {
    const d = this.draft!,
      t = ui(this.d.getLang());
    return (d.corrections ?? [])
      .map(
        (r) =>
          `${t("Correction")}: ${t(r.type === "WORK_LOGGED" ? "Earned" : "Received")} ${formatINR(r.amountPaise)} → ${formatINR((r.type === "WORK_LOGGED" ? d.earnedPaise : d.paidPaise) ?? 0)}. `,
      )
      .join("");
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
    if (d.newEmployer) {
      const matches = (await this.d.ledger.employers()).filter(e => [e.name, ...e.aliases].some(name => name.toLocaleLowerCase() === d.employer!.name.toLocaleLowerCase()));
      if (matches.length > 1) {
        this.pending = { type: "PICK_EMPLOYER", candidates: matches };
        return this.reply(m.askPick(matches.map(displayName)));
      }
      if (matches.length === 1) { d.employer = matches[0]; d.newEmployer = false; }
    }
    const all = await this.d.ledger.transactions();
    const reversed = new Set(
      all.filter((r) => r.type === "REVERSAL").map((r) => r.correctsId),
    );
    // Each part of a combined command gets an independent explicit decision.
    for (const type of ["WORK_LOGGED", "PAYMENT_RECEIVED"] as const) {
      const amount = type === "WORK_LOGGED" ? d.earnedPaise : d.paidPaise;
      if (amount === undefined) continue;
      const records = all.filter(
        (r) =>
          r.employerId === d.employer!.id &&
          r.effectiveDate === d.date &&
          r.type === type &&
          !reversed.has(r.id) &&
          !d.reviewedIds?.includes(r.id),
      );
      if (records.length) {
        this.pending = { type: "DUPLICATE", records };
        this.phase = "CLARIFYING";
        return this.reply(this.existingPrompt(records));
      }
    }
    this.phase = "SAVING";
    const res = await this.d.ledger.commit({
      commandId: d.commandId,
      employerId: d.employer.id,
      newEmployer: d.newEmployer ? d.employer : undefined,
      date: d.date,
      earnedPaise: d.earnedPaise,
      paidPaise: d.paidPaise,
      work: d.work,
      reverseIds: d.reverseIds,
    });
    const sum = await this.d.ledger.summary({ employerId: d.employer.id });
    const receiptDraft = this.view();
    this.draft = null;
    this.pending = null;
    this.phase = "COMPLETED";
    return this.reply(m.saved(m.explain(d.employer.name, sum)), {
      saved: res.saved,
      alreadySaved: res.alreadySaved,
      receiptDraft,
      draft: undefined,
    });
  }

  // ---------- read-only queries ----------
  private async answerQuery(p: Parsed, employers: Employer[]): Promise<Reply> {
    const m = this.m();
    const txs = await this.d.ledger.transactions();
    this.phase = "REVIEWING";
    if (p.ambiguousDate)
      return this.reply(
        p.query
          ? ui(this.d.getLang())("Query date clarification")
          : this.askDate(),
      );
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
      return this.reply(
        m.statementReady(e?.name ?? ui(this.d.getLang())("All employers")),
        {
          navigate: {
            screen: "statement",
            employerId: e?.id,
            period: { from: p.query?.from, to: p.query?.to },
          },
        },
      );
    }
    if (p.employer.status === "ambiguous" && !p.query?.employerIds?.length)
      return this.reply(m.askPick(p.employer.candidates.map(displayName)));
    if (p.employer.status === "unknown" && !p.query?.employerIds?.length)
      return this.reply(m.askEmployer());
    if (p.query) {
      const ids =
        p.query.employerIds ??
        (p.employer.status === "match" ? [p.employer.employer.id] : undefined);
      const query = { ...p.query, employerIds: ids };
      const result = queryLedger(
        txs,
        employers,
        query,
        this.today(),
        this.d.getLang(),
      );
      this.lastQuery = query;
      return this.reply(result.say, {
        queryResult: result,
        balances: result.rows.map((row) => ({
          employerId: row.employerId,
          name: row.name,
          balancePaise: summarize(txs, {
            employerId: row.employerId,
            to: result.to,
          }).balancePaise,
          kind: summarize(txs, { employerId: row.employerId, to: result.to })
            .kind,
        })),
      });
    }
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

import { addDays } from "../domain/dates";
import type { Employer } from "../domain/types";
import { resolveEmployer, type EmployerResolution } from "./employers";
import { extractAmounts, normaliseAmounts, unsafeAmount } from "./numbers";
import { WORDS, WORK_LABELS, hasAny, norm, tokens } from "./text";

export type Intent =
  | "LOG_WORK"
  | "LOG_PAYMENT"
  | "QUERY_BALANCE"
  | "GENERATE_STATEMENT"
  | "CONFIRM"
  | "CORRECT"
  | "CLARIFY"
  | "CANCEL"
  | "REPEAT"
  | "UNKNOWN";

export interface Parsed {
  intent: Intent;
  raw: string;
  yes: boolean;
  no: boolean;
  employer: EmployerResolution;
  earnedPaise?: number;
  paidPaise?: number;
  neutralPaise?: number; // an amount whose meaning (earned vs received) is unknown
  ambiguousDate?: boolean;
  extraAmounts?: boolean; // more amounts heard than could be placed
  invalidAmount?: boolean;
  work?: string;
  date?: string;
  negatedPayment?: boolean;
  week?: boolean;
}

export interface ParseContext {
  employers: Employer[];
  today: string;
  hasDraft: boolean;
}

/** IntentResolver strategy: deterministic parser by default; an LLM fallback could implement the same interface. */
export interface IntentResolver {
  resolve(text: string, ctx: ParseContext): Promise<Parsed>;
}
export class DeterministicResolver implements IntentResolver {
  async resolve(text: string, ctx: ParseContext) {
    return parseUtterance(text, ctx);
  }
}

const AMOUNT_BOUNDARY = /(?<![\d,.])\d[\d,]*(?:\.\d+)?/g;

function splitClauses(text: string): string[] {
  return text.split(CLAUSE_SPLIT).flatMap((clause) => {
    const occurrences = [...clause.matchAll(AMOUNT_BOUNDARY)];
    if (occurrences.length !== 2) return [clause];
    const boundary = occurrences[1].index!;
    const work = clause.slice(0, boundary);
    const payment = clause.slice(boundary);
    return classifyKind(work) === "EARNED" && classifyKind(payment) === "PAID"
      ? [work, payment]
      : [clause];
  });
}

const CLAUSE_SPLIT =
  /,(?!\d)|[;।\n]|\.\s| and | aur | mariyu | और | మరియు | but | lekin | inka /;

export function classifyKind(raw: string): "PAID" | "EARNED" | undefined {
  const t = norm(raw),
    tk = tokens(t);
  if (hasAny(t, tk, WORDS.pay)) return "PAID";
  if (hasAny(t, tk, [...WORDS.work, ...WORDS.pending])) return "EARNED";
  return undefined;
}

const DUPLICATE_CHOICES = {
  SAME: [
    "same", "same entry", "already recorded", "duplicate",
    "aade", "ade", "wahi", "vahi", "అదే", "वही",
  ],
  ANOTHER: [
    "another", "another entry", "another payment", "add another", "add new",
    "separate", "different", "new", "inkoka", "ఇంకొకటి", "doosra", "dusra",
    "दूसरा", "alag", "వేరే",
  ],
  CORRECT: [
    "correct", "correct existing", "correct previous", "correct previous record",
    "replace", "sari", "సరి", "sudhar", "सुधार",
  ],
} as const;

export function classifyDuplicate(
  raw: string,
): keyof typeof DUPLICATE_CHOICES | undefined {
  // Require a complete answer so negated or conflicting choices stay pending.
  const answer = tokens(norm(raw)).join(" ");
  return (Object.keys(DUPLICATE_CHOICES) as (keyof typeof DUPLICATE_CHOICES)[])
    .find((choice) => DUPLICATE_CHOICES[choice].some((phrase) => phrase === answer));
}

function extractFields(t: string, ctx: ParseContext) {
  const clauses = t
    .split(/,(?!\d)|[;।\n]|\.\s/)
    .flatMap((clause) => splitClauses(normaliseAmounts(clause)))
    .map((c) => c.trim())
    .filter(Boolean);
  let earned: number | undefined,
    paid: number | undefined,
    neutral: number | undefined;
  let workSeen = false,
    paySeen = false,
    found = 0,
    placed = 0;
  for (const c of clauses) {
    const tk = tokens(c);
    const amts = extractAmounts(c);
    found += amts.length;
    const isPay = hasAny(c, tk, WORDS.pay);
    const isWork = hasAny(c, tk, WORDS.work);
    if (isPay) paySeen = true;
    else if (isWork) workSeen = true;
    const a = amts[0];
    if (a === undefined) continue;
    if (isPay && paid === undefined) {
      paid = a;
      placed++;
    } else if (!isPay && isWork && earned === undefined) {
      earned = a;
      placed++;
    } else if (neutral === undefined) {
      neutral = a;
      placed++;
    }
  }
  if (workSeen && earned === undefined && neutral !== undefined) {
    earned = neutral;
    neutral = undefined;
  } else if (paySeen && paid === undefined && neutral !== undefined) {
    paid = neutral;
    neutral = undefined;
  }
  const tk = tokens(t);
  let date: string | undefined;
  const yesterday = hasAny(t, tk, WORDS.yesterday);
  const today = hasAny(t, tk, WORDS.today);
  const ambiguousDate =
    (yesterday && today) || tk.includes("kal") || tk.includes("कल");
  if (!ambiguousDate && yesterday) date = addDays(ctx.today, -1);
  else if (!ambiguousDate && today) date = ctx.today;
  const work = WORK_LABELS.find(([keys]) =>
    keys.some((k) => t.includes(k)),
  )?.[1];
  return {
    earned,
    paid,
    neutral,
    workSeen,
    paySeen,
    found,
    placed,
    date,
    ambiguousDate,
    work,
  };
}

export function parseUtterance(raw: string, ctx: ParseContext): Parsed {
  const t = norm(raw);
  const tk = tokens(t);
  const yes = WORDS.yes.includes(t.replace(/[.!?।]+$/, "").trim());
  const no = hasAny(t, tk, WORDS.no);
  const base: Parsed = {
    intent: "UNKNOWN",
    raw,
    yes,
    no,
    employer: { status: "none" },
  };

  if (hasAny(t, tk, WORDS.statement))
    return {
      ...base,
      intent: "GENERATE_STATEMENT",
      employer: resolveEmployer(t, ctx.employers),
    };
  if (hasAny(t, tk, WORDS.cancel)) return { ...base, intent: "CANCEL" };
  if (hasAny(t, tk, WORDS.repeat)) return { ...base, intent: "REPEAT" };
  if (unsafeAmount(t))
    return { ...base, intent: "CLARIFY", invalidAmount: true };

  const f = extractFields(t, ctx);
  const week = hasAny(t, tk, WORDS.week);

  // Negation must never become a payment: "I didn't receive ₹500".
  if (hasAny(t, tk, WORDS.negation))
    return {
      ...base,
      intent: "CLARIFY",
      negatedPayment: true,
      neutralPaise: f.neutral ?? f.paid,
    };

  if (hasAny(t, tk, WORDS.balance) && f.found === 0)
    return {
      ...base,
      intent: "QUERY_BALANCE",
      week,
      date: f.date,
      ambiguousDate: f.ambiguousDate,
      employer: resolveEmployer(t, ctx.employers),
    };
  if (
    week &&
    f.found === 0 &&
    hasAny(t, tk, ["earn", "earned", "sampadinchanu", "kamaya"])
  )
    return {
      ...base,
      intent: "QUERY_BALANCE",
      week: true,
      employer: resolveEmployer(t, ctx.employers),
    };

  const employer = resolveEmployer(t, ctx.employers, {
    bare: ctx.hasDraft && f.found === 0 && !f.workSeen && !f.paySeen,
  });
  const fields = {
    earnedPaise: f.earned,
    paidPaise: f.paid,
    neutralPaise: f.neutral,
    extraAmounts: f.found > f.placed,
    work: f.work,
    date: f.date,
    ambiguousDate: f.ambiguousDate,
    employer,
  };
  const hasFields =
    f.found > 0 ||
    f.workSeen ||
    f.paySeen ||
    f.date !== undefined ||
    f.ambiguousDate ||
    employer.status !== "none";

  if (ctx.hasDraft) {
    if (hasFields) return { ...base, ...fields, intent: "CORRECT" };
    if (no) return { ...base, intent: "CORRECT" };
    if (yes && !no) return { ...base, intent: "CONFIRM" };
    return base;
  }
  if (f.workSeen || (f.paySeen && f.found > 0) || f.found > 0 || f.paySeen)
    return {
      ...base,
      ...fields,
      intent: f.workSeen ? "LOG_WORK" : f.paySeen ? "LOG_PAYMENT" : "CLARIFY",
    };
  if (yes && !no) return { ...base, intent: "CONFIRM" };
  return base;
}

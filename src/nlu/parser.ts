import { dateEntities, interpretEntities } from "./entities";
import type { Employer } from "../domain/types";
import { resolveEmployer, type EmployerResolution } from "./employers";
import { unsafeAmount } from "./numbers";
import { WORDS, hasAny, norm, tokens } from "./text";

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
  lang?: string;
  pending?: string;
  draft?: {
    employerId?: string;
    earnedPaise?: number;
    paidPaise?: number;
    date: string;
    version: number;
  };
  signal?: AbortSignal;
}

/** Both local and model interpreters feed the same validated dialogue executor. */
export interface IntentResolver {
  resolve(text: string, ctx: ParseContext): Promise<Parsed>;
}
export class DeterministicResolver implements IntentResolver {
  async resolve(text: string, ctx: ParseContext) {
    return parseUtterance(text, ctx);
  }
}

export function classifyKind(raw: string): "PAID" | "EARNED" | undefined {
  const t = norm(raw),
    tk = tokens(t);
  const paid = hasAny(t, tk, WORDS.pay);
  const earned = hasAny(t, tk, [...WORDS.work, ...WORDS.pending]);
  return paid === earned ? undefined : paid ? "PAID" : "EARNED";
}

export function classifyDuplicate(
  raw: string,
): "SAME" | "ANOTHER" | "CORRECT" | undefined {
  const t = norm(raw),
    tk = tokens(t);
  if (
    hasAny(t, tk, ["correct", "sari", "సరి", "sudhar", "सुधार", "replace"]) &&
    !hasAny(t, tk, ["same"])
  )
    return "CORRECT";
  if (
    hasAny(t, tk, [
      "another",
      "separate",
      "different",
      "new",
      "inkoka",
      "ఇంకొకటి",
      "doosra",
      "dusra",
      "दूसरा",
      "alag",
      "వేరే",
    ])
  )
    return "ANOTHER";
  if (
    hasAny(t, tk, [
      "same",
      "aade",
      "ade",
      "wahi",
      "vahi",
      "అదే",
      "वही",
      "duplicate",
    ])
  )
    return "SAME";
  return undefined;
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
  if (unsafeAmount(dateEntities(t, ctx.today).text))
    return { ...base, intent: "CLARIFY", invalidAmount: true };

  const f = interpretEntities(t, ctx.today);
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

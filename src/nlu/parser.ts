import { dateEntities, interpretEntities } from "./entities";
import type { Employer } from "../domain/types";
import { resolveEmployer, type EmployerResolution } from "./employers";
import { unsafeAmount } from "./numbers";
import { WORDS, hasAny, norm, tokens } from "./text";
import { queryPeriod, readQuery, type LedgerQuery } from "./queries";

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
  query?: LedgerQuery;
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
  query?: LedgerQuery;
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

const DUPLICATE_CHOICES = {
  SAME: [
    "same",
    "same entry",
    "already recorded",
    "duplicate",
    "aade",
    "ade",
    "wahi",
    "vahi",
    "అదే",
    "वही",
  ],
  ANOTHER: [
    "another",
    "another entry",
    "another payment",
    "add another",
    "add new",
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
  ],
  CORRECT: [
    "correct",
    "correct existing",
    "correct previous",
    "correct previous record",
    "replace",
    "sari",
    "సరి",
    "sudhar",
    "सुधार",
  ],
} as const;

export function classifyDuplicate(
  raw: string,
): keyof typeof DUPLICATE_CHOICES | undefined {
  // Require a complete answer so negated or conflicting choices stay pending.
  const answer = tokens(norm(raw)).join(" ");
  return (
    Object.keys(DUPLICATE_CHOICES) as (keyof typeof DUPLICATE_CHOICES)[]
  ).find((choice) =>
    DUPLICATE_CHOICES[choice].some((phrase) => phrase === answer),
  );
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

  const read = readQuery(raw, ctx.today, ctx.hasDraft ? undefined : ctx.query);
  if (
    read &&
    !hasAny(t, tk, WORDS.statement) &&
    (!/\d/.test(read.period.text) ||
      /how much|what|tell me|show me|ఎంత|कितन|kitna|entha/u.test(t))
  ) {
    let resolution = resolveEmployer(t, ctx.employers);
    if (resolution.status === "none") {
      const named = t.match(
        /(?:how much (?:did|has|does)|from)\s+([\p{L}\p{M}]+)(?=\s+(?:pay|paid|give|gave|spend|spent|send|sent|receive|receiv|earn)|[?.!]|$)/u,
      )?.[1];
      if (
        named &&
        !["i", "me", "all", "everyone", "every", "my", "the"].includes(named)
      )
        resolution = resolveEmployer(named, ctx.employers, { bare: true });
    }
    const all =
      /all employers|everyone|every employer|అందరి|అందరు|అందరి దగ్గర|सब|सभी/u.test(
        t,
      );
    const ids = ctx.employers
      .filter((e) =>
        [e.name, ...e.aliases].some((name) => {
          const needle = norm(name);
          return needle.length > 1 && ` ${t} `.includes(` ${needle} `);
        }),
      )
      .map((e) => e.id);
    const uniquelyNamed = ctx.employers.filter((e) =>
      [e.name, ...e.aliases].some((name) => {
        const needle = norm(name);
        return (
          needle.length > 1 &&
          ` ${t} `.includes(` ${needle} `) &&
          !ctx.employers.some(
            (other) =>
              other.id !== e.id &&
              [other.name, ...other.aliases].some(
                (alias) => norm(alias) === needle,
              ),
          )
        );
      }),
    );
    return {
      ...base,
      intent: "QUERY_BALANCE",
      week: hasAny(t, tk, WORDS.week),
      query: {
        ...read.query,
        employerIds: all
          ? undefined
          : ids.length > 1 &&
              uniquelyNamed.length > 1 &&
              /\band\b|और|మరియు|,/u.test(t)
            ? ids
            : ids.length === 0 &&
                read.period.recognized &&
                !/how much|what|ఎంత|कितन|kitna|entha/u.test(t)
              ? ctx.query?.employerIds
              : undefined,
      },
      ambiguousDate: read.period.ambiguous,
      employer: all ? { status: "none" } : resolution,
    };
  }

  if (hasAny(t, tk, WORDS.statement))
    return {
      ...base,
      intent: "GENERATE_STATEMENT",
      query: {
        metric: "balance",
        from: queryPeriod(t, ctx.today).from,
        to: queryPeriod(t, ctx.today).to,
      },
      ambiguousDate: queryPeriod(t, ctx.today).ambiguous,
      employer: /all employers|అందరి|सभी/u.test(t)
        ? { status: "none" }
        : resolveEmployer(t, ctx.employers),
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

import { addDays, validDate } from "../domain/dates";
import { amountTokens, type AmountToken } from "./numbers";
import { WORDS, WORK_LABELS, hasAny, tokens } from "./text";

export type MoneyRole = "earned" | "paid";
interface Cue {
  start: number;
  end: number;
  role: MoneyRole;
}
export interface Meaning {
  earned?: number;
  paid?: number;
  neutral?: number;
  found: number;
  placed: number;
  workSeen: boolean;
  paySeen: boolean;
  date?: string;
  ambiguousDate: boolean;
  work?: string;
}

/** Lexicon entries are reusable semantic cues, never complete command sentences. */
function cues(text: string): Cue[] {
  const out: Cue[] = [];
  for (const [role, words] of [
    ["earned", WORDS.work],
    ["paid", WORDS.pay],
  ] as const) {
    for (const word of words) {
      let at = text.indexOf(word);
      while (at >= 0) {
        const before = text[at - 1],
          after = text[at + word.length];
        if (
          (!before || !/[\p{L}\p{M}]/u.test(before)) &&
          (!after || !/[\p{L}\p{M}]/u.test(after))
        )
          out.push({ start: at, end: at + word.length, role });
        at = text.indexOf(word, at + word.length);
      }
    }
  }
  const minimal = out
    .sort((a, b) => a.start - b.start)
    .filter(
      (cue, i, all) =>
        !all.some(
          (other, j) =>
            j !== i &&
            other.role === cue.role &&
            other.start <= cue.start &&
            other.end >= cue.end &&
            other.end - other.start > cue.end - cue.start,
        ),
    );
  return minimal.reduce<Cue[]>((groups, cue) => {
    const last = groups.at(-1);
    if (
      last?.role === cue.role &&
      !amountTokens(text.slice(last.end, cue.start)).length
    )
      last.end = cue.end;
    else groups.push({ ...cue });
    return groups;
  }, []);
}

function bindAmounts(
  text: string,
  amounts: AmountToken[],
  anchors: Cue[],
): (MoneyRole | undefined)[] {
  // Each amount can see only cues before the next amount or after the previous
  // one. Solve assignments jointly, so one verb cannot consume two amounts.
  const choices = amounts.map((money, i) =>
    anchors
      .map((cue, j) => ({ cue, j }))
      .filter(
        ({ cue }) =>
          cue.start >= (amounts[i - 1]?.end ?? 0) &&
          cue.end <= (amounts[i + 1]?.start ?? text.length),
      ),
  );
  let best = Infinity;
  let solutions: (MoneyRole | undefined)[][] = [];
  let visited = 0;
  let truncated = false;
  function search(
    i: number,
    used: Set<number>,
    roles: (MoneyRole | undefined)[],
    cost: number,
  ) {
    if (++visited > 4096) {
      truncated = true;
      return;
    }
    if (cost > best) return;
    if (i === amounts.length) {
      if (cost < best) {
        best = cost;
        solutions = [];
      }
      solutions.push(roles);
      return;
    }
    search(i + 1, used, [...roles, undefined], cost + 1000);
    for (const { cue, j } of choices[i]) {
      if (used.has(j)) continue;
      const distance = Math.max(
        cue.start - amounts[i].end,
        amounts[i].start - cue.end,
        0,
      );
      used.add(j);
      search(i + 1, used, [...roles, cue.role], cost + distance);
      used.delete(j);
    }
  }
  search(0, new Set(), [], 0);
  if (truncated) return amounts.map(() => undefined);
  return amounts.map((_, i) =>
    solutions.length && solutions.every((s) => s[i] === solutions[0][i])
      ? solutions[0][i]
      : undefined,
  );
}

/** Dates are extracted before amounts, preventing date digits becoming money. */
export function dateEntities(text: string, today: string) {
  const dates = new Set<string>();
  let uncertain = false;
  let rest = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => {
    if (validDate(date) && date <= today) dates.add(date);
    else uncertain = true;
    return " ".repeat(date.length);
  });
  rest = rest.replace(/\b(\d+)\s+days?\s+ago\b/g, (raw, n) => {
    if (Number(n) <= 3650) dates.add(addDays(today, -Number(n)));
    else uncertain = true;
    return " ".repeat(raw.length);
  });
  const tk = tokens(rest);
  if (hasAny(rest, tk, WORDS.today)) dates.add(today);
  if (hasAny(rest, tk, WORDS.yesterday)) dates.add(addDays(today, -1));
  if (tk.includes("kal") || tk.includes("कल")) uncertain = true;
  return {
    text: rest,
    date: dates.size === 1 ? [...dates][0] : undefined,
    ambiguousDate: uncertain || dates.size > 1,
  };
}

/** Composes money entities with local action cues, independently of dialogue. */
export function interpretEntities(text: string, today: string): Meaning {
  const dates = dateEntities(text, today);
  const result: Meaning = {
    found: 0,
    placed: 0,
    workSeen: false,
    paySeen: false,
    date: dates.date,
    ambiguousDate: dates.ambiguousDate,
  };
  // Numeric conjunctions remain inside a number expression. Clause boundaries
  // keep unrelated number expressions from being added together.
  const clauses = dates.text.split(
    /,(?!\d)|[;।]|\.(?=\s)|\b(?:but|lekin|inka)\b/u,
  );
  const unresolved: number[] = [];
  for (const clause of clauses) {
    const amounts = amountTokens(clause);
    if (amounts.length > 12) {
      result.found += amounts.length;
      return result;
    }
    const anchors = cues(clause);
    result.workSeen ||= anchors.some((c) => c.role === "earned");
    result.paySeen ||= anchors.some((c) => c.role === "paid");
    result.found += amounts.length;
    const alternativeRoles =
      (amounts.length === 1 || /\b(?:or|ya)\b|లేదా|या/u.test(clause)) &&
      new Set(anchors.map((c) => c.role)).size > 1;
    const roles = alternativeRoles
      ? amounts.map(() => undefined)
      : bindAmounts(clause, amounts, anchors);
    amounts.forEach((money, i) => {
      const role = roles[i];
      if (role && result[role] === undefined) {
        result[role] = money.paise;
        result.placed++;
      } else unresolved.push(money.paise);
    });
  }
  // A lone amount in a following clause may complete a single action, e.g.
  // “worked at Sharma's house, 500 pending”. Ambiguous action types stay unknown.
  if (unresolved.length === 1) {
    const role =
      result.workSeen && !result.paySeen
        ? "earned"
        : result.paySeen && !result.workSeen
          ? "paid"
          : undefined;
    if (role && result[role] === undefined) {
      result[role] = unresolved[0];
      result.placed++;
    } else if (result.earned === undefined && result.paid === undefined) {
      result.neutral = unresolved[0];
      result.placed++;
    }
  } else if (unresolved.length) result.neutral = unresolved[0];
  result.work = WORK_LABELS.find(([words]) =>
    words.some((word) => text.includes(word)),
  )?.[1];
  return result;
}

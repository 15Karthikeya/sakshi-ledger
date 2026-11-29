import { addDays, addMonths, validDate } from "../domain/dates";
import { norm } from "./text";
import { normaliseAmounts } from "./numbers";

export type QueryMetric = "balance" | "received" | "earned";
export interface LedgerQuery {
  metric: QueryMetric;
  from?: string;
  to?: string;
  employerIds?: string[];
}
const smallNumbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  ఒక: 1,
  ఒక్క: 1,
  రెండు: 2,
  మూడు: 3,
  నాలుగు: 4,
  ఐదు: 5,
  ఆరు: 6,
  ఏడు: 7,
  ఎనిమిది: 8,
  తొమ్మిది: 9,
  పది: 10,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  छह: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
};
const units =
  "days?|weeks?|months?|years?|రోజు(?:లు|ల్లో|లలో)?|వారా(?:లు|ల్లో)|నెల(?:లు|ల్లో|ల)?|సంవత్సరా(?:లు|ల్లో)|दिन(?:ों)?|हफ्ते|सप्ताह|महीन(?:ा|े|ों)|साल";
const monthBlock = (today: string, count: number) => {
  const first = addMonths(`${today.slice(0, 7)}-01`, -count);
  return { from: first, to: addDays(addMonths(first, 1), -1) };
};
/** A bounded date grammar, shared by every read-only query rather than money extraction. */
export function queryPeriod(raw: string, today: string) {
  let text = norm(raw).replace(/[०-९౦-౯]/g, (c) =>
    String(c.charCodeAt(0) - (c >= "౦" ? 0x0c66 : 0x0966)),
  );
  text = text.replace(
    new RegExp(
      `(last|past|previous|గత|పోయిన|पिछले|पिछली)\\s+([^.,!?]{1,60}?)\\s+(${units})`,
      "gu",
    ),
    (_all, prefix, count, unit) =>
      `${prefix} ${normaliseAmounts(count)} ${unit}`,
  );
  for (const [word, n] of Object.entries(smallNumbers))
    text = text.replace(
      new RegExp(`(?<![\\p{L}\\p{M}])${word}(?![\\p{L}\\p{M}])`, "gu"),
      String(n),
    );
  let from: string | undefined,
    to: string | undefined,
    recognized = false,
    ambiguous = false;
  if (
    new RegExp(`(?:[-−]\\s*\\d+|\\d+\\.\\d+)\\s*(?:${units})`, "u").test(text)
  )
    ambiguous = true;
  const dates = text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  if (dates.length) {
    recognized = true;
    if (dates.length > 2 || dates.some((d) => !validDate(d) || d > today))
      ambiguous = true;
    else if (dates.length === 2) {
      [from, to] = dates;
      if (from > to) ambiguous = true;
    } else if (/\b(?:since|from)\b|నుంచి|से/u.test(text)) {
      from = dates[0];
      to = today;
    } else to = dates[0];
    text = text.replace(/\d{4}-\d{2}-\d{2}/g, " ");
  }
  const relative = new RegExp(
    `(?:last|past|previous|గత|పోయిన|पिछले|पिछली)?\\s*(\\d+)\\s*(${units})\\s*(ago|before|క్రితం|ముందు|पहले)?`,
    "gu",
  );
  const spans = [...text.matchAll(relative)];
  if (spans.length > 1 || (spans.length && recognized)) ambiguous = true;
  if (spans.length) {
    recognized = true;
    const match = spans[0],
      n = Number(match[1]),
      unit = match[2];
    if (n < 1 || n > 3650) ambiguous = true;
    else if (/month|నెల|महीन/u.test(unit)) {
      if (n > 120) ambiguous = true;
      else if (match[3]) ({ from, to } = monthBlock(today, n));
      else {
        from = addMonths(today, -n);
        to = today;
      }
    } else if (/year|సంవత్సర|साल/u.test(unit)) {
      if (n > 10) ambiguous = true;
      else {
        from = addMonths(today, -12 * n);
        to = today;
      }
    } else {
      const days = n * (/week|వారా|हफ्ते|सप्ताह/u.test(unit) ? 7 : 1);
      if (days > 3650) ambiguous = true;
      else if (match[3]) {
        from = to = addDays(today, -days);
      } else {
        from = addDays(today, 1 - days);
        to = today;
      }
    }
    text = text.replace(relative, " ");
  }
  if (!recognized) {
    if (
      /last month|previous month|గత నెల|పోయిన నెల|पिछले महीने|पिछला महीना/u.test(text)
    ) {
      ({ from, to } = monthBlock(today, 1));
      recognized = true;
    } else if (/this month|ఈ నెల|इस महीने/u.test(text)) {
      from = `${today.slice(0, 7)}-01`;
      to = today;
      recognized = true;
    } else if (
      /last week|this week|గత వారం|ఈ వారం|पिछले सप्ताह|इस सप्ताह/u.test(text)
    ) {
      from = addDays(today, -6);
      to = today;
      recognized = true;
    } else if (/yesterday|నిన్న|कल तक/u.test(text)) {
      from = to = addDays(today, -1);
      recognized = true;
    } else if (/\btoday\b|ఈరోజు|ఇవాళ|आज/u.test(text)) {
      from = to = today;
      recognized = true;
    }
  }
  // Unhandled temporal language must not silently become an all-time answer.
  if (
    !recognized &&
    /\b(?:in|during|since|before|after)\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/u.test(
      text,
    )
  )
    ambiguous = true;
  if (
    !recognized &&
    /\b(?:last|past|ago|before|between|since)\b|గత|క్రితం|पिछले|पहले/u.test(text)
  )
    ambiguous = true;
  return { from, to, text, recognized, ambiguous };
}
export function readQuery(raw: string, today: string, previous?: LedgerQuery) {
  const period = queryPeriod(raw, today),
    text = norm(raw);
  const question =
    /how much|how many|tell me|show me|what|total|balance|pending|owed|due|baaki|kitna|kitne|entha|ఎంత|మొత్తం|బాకీ|కిత్నా|कितन|कुल|बाकी/u.test(
      text,
    );
  const received =
    /receiv|paid|pay\b|payment|spent|spending|sent|transferr|gave|given|చెల్లించ|అందిన|అందుకున్న|ఇచ్చా|వచ్చా|పొందిన|చెల్లింపు|मिले|मिला|दिया|दिए|भुगतान|खर्च/u.test(
      text,
    );
  const earned =
    /earn|work|income|salary|wages|సంపాద|పని|జీతం|कमाई|कमाया|काम|वेतन/u.test(text);
  const balance =
    /balance|pending|owe|due|raavali|to get|to collect|baaki|బాకీ|రావాలి|రావాల్సి|बाकी|बकाया/u.test(
      text,
    );
  if (
    !question &&
    !(period.recognized && (received || earned || previous)) &&
    !/payments|earnings/u.test(text)
  )
    return;
  if (
    !received &&
    !earned &&
    !balance &&
    !previous &&
    !/how much|ఎంత|कितन|kitna|entha/u.test(text)
  )
    return;
  return {
    query: {
      metric: balance
        ? "balance"
        : received
          ? "received"
          : earned
            ? "earned"
            : ((!question ? previous?.metric : undefined) ?? "balance"),
      from: period.from,
      to: period.to,
    } as LedgerQuery,
    period,
  };
}

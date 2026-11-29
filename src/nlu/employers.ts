import { displayName, type Employer } from "../domain/types";
import { WORDS, hasAny, levenshtein, norm, tokens } from "./text";
import { nameSound } from "./phonetics";
import { amountTokens } from "./numbers";

export type EmployerResolution =
  | { status: "none" }
  | { status: "match"; employer: Employer }
  | { status: "ambiguous"; candidates: Employer[] }
  | { status: "unknown"; name: string };

const HON =
  /([\p{L}\p{M}]+)\s+(?:gari|garu|ji|madam|mam|sir|sahab|saab|aunty|uncle|bhai|anna|akka)(?=[^\p{L}\p{M}]|$)/u;
const KE_GHAR = /([\p{L}\p{M}]+)\s+(?:ke|ki)\s+(?:ghar|yahan|intlo)/u;
const FROM = /\b(?:from|at|for)\s+([\p{L}\p{M}]+)/u;
const STOP = new Set([
  "ivala",
  "ivvala",
  "aaj",
  "today",
  "ninna",
  "yesterday",
  "naaku",
  "mujhe",
  "me",
  "my",
  "i",
  "the",
  "a",
  "from",
  "to",
  "kal",
  "ee",
  "ko",
  "ka",
  "ki",
  "ke",
  "ni",
  "work",
  "kaam",
  "pani",
  "baaki",
  "kitna",
  "entha",
  "yes",
  "no",
  "ok",
  "sir",
  "madam",
]);

export const capitalise = (s: string) =>
  /^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s;

function extractName(t: string, bare: boolean): string | undefined {
  const m = HON.exec(t) ?? KE_GHAR.exec(t) ?? FROM.exec(t);
  const cand = m?.[1];
  if (cand && cand.length >= 2 && !STOP.has(cand) && !/^\d/.test(cand))
    return cand;
  let withoutAmounts = t;
  for (const money of amountTokens(t).reverse())
    withoutAmounts =
      withoutAmounts.slice(0, money.start) +
      " ".repeat(money.end - money.start) +
      withoutAmounts.slice(money.end);
  const remaining = tokens(withoutAmounts).filter(
    (x) =>
      /^[\p{L}\p{M}]{2,}$/u.test(x) &&
      !STOP.has(x) &&
      !hasAny(x, [x], Object.values(WORDS).flat()) &&
      ![
        "actually",
        "please",
        "rupees",
        "hundred",
        "thousand",
        "and",
        "or",
      ].includes(x),
  );
  if (!bare && remaining.length === 1 && t.startsWith(remaining[0]))
    return remaining[0];
  if (bare) {
    const toks = tokens(t).filter(
      (x) =>
        !STOP.has(x) &&
        !hasAny(
          x,
          [x],
          [
            ...WORDS.yes,
            ...WORDS.no,
            ...WORDS.pay,
            ...WORDS.work,
            ...WORDS.pending,
          ],
        ),
    );
    if (toks.length === 1 && /^[\p{L}\p{M}]{2,}$/u.test(toks[0]))
      return toks[0];
  }
  return undefined;
}

/** Never guesses between people. Exact first-name token wins only if it is unique; near-spellings are tolerated (read-back protects). */
export function resolveEmployer(
  text: string,
  employers: Employer[],
  opts: { bare?: boolean } = {},
): EmployerResolution {
  const t = norm(text);
  const toks = tokens(t);
  const keyOf = (e: Employer) => norm(e.name).split(" ")[0];
  const aliasKeys = (e: Employer) =>
    e.aliases.map((a) => tokens(norm(a)).join(" "));
  const phrase = ` ${toks.join(" ")} `;
  const exact: Employer[] = [];
  const fuzzy: Employer[] = [];
  for (const e of employers) {
    const k = keyOf(e);
    if (
      toks.includes(k) ||
      aliasKeys(e).some((a) => a && phrase.includes(` ${a} `))
    )
      exact.push(e);
    else if (
      toks.some(
        (x) =>
          !STOP.has(x) &&
          ((x.length >= 4 && k.length >= 4 && levenshtein(x, k) <= 1) ||
            (/[^\x00-\x7f]/.test(x + k) &&
              nameSound(x).length >= 2 &&
              nameSound(x) === nameSound(k))),
      )
    )
      fuzzy.push(e);
  }
  const pool = exact.length ? exact : fuzzy;
  if (pool.length === 1) return { status: "match", employer: pool[0] };
  if (pool.length > 1) {
    const narrowed = pool.filter(
      (e) =>
        (e.label && tokens(norm(e.label)).every((x) => toks.includes(x))) ||
        (e.name.includes(" ") &&
          phrase.includes(` ${tokens(norm(e.name)).join(" ")} `)),
    );
    if (narrowed.length === 1)
      return { status: "match", employer: narrowed[0] };
    return { status: "ambiguous", candidates: pool };
  }
  const name = extractName(t, !!opts.bare);
  return name
    ? { status: "unknown", name: capitalise(name) }
    : { status: "none" };
}

/** Pick one of several candidates from an answer such as "Banjara Hills", "Sharma Madhapur" or "first". */
export function pickCandidate(
  text: string,
  candidates: Employer[],
): Employer | undefined {
  const t = norm(text);
  const toks = tokens(t);
  const byLabel = candidates.filter(
    (e) => e.label && tokens(norm(e.label)).every((x) => toks.includes(x)),
  );
  if (byLabel.length === 1) return byLabel[0];
  if (hasAny(t, toks, WORDS.first)) return candidates[0];
  if (hasAny(t, toks, WORDS.second)) return candidates[1];
  const byName = candidates.filter(
    (e) => displayName(e).length && toks.includes(norm(e.name).split(" ")[0]),
  );
  return byName.length === 1 ? byName[0] : undefined;
}

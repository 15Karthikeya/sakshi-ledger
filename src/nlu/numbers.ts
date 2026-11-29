/** Extract amounts (in paise) from a clause: digits, Indian grouping, "5k", and Telugu/Hindi/English number words. */
const UNITS: Record<string, number> = {
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  gyarah: 11,
  barah: 12,
  pandrah: 15,
  bees: 20,
  tees: 30,
  chalis: 40,
  pachas: 50,
  sattar: 70,
  assi: 80,
  nabbe: 90,
  ఇరవై: 20,
  ముప్పై: 30,
  నలభై: 40,
  యాభై: 50,
  అరవై: 60,
  డెబ్బై: 70,
  ఎనభై: 80,
  తొంభై: 90,
  ఇరవయ్యైదు: 25,
  యాభయ్యైదు: 55,
  పన్నెండు: 12,
  పదిహేను: 15,
  बीस: 20,
  तीस: 30,
  चालीस: 40,
  पचास: 50,
  साठ: 60,
  सत्तर: 70,
  अस्सी: 80,
  नब्बे: 90,
  ग्यारह: 11,
  बारह: 12,
  पंद्रह: 15,
  पच्चीस: 25,
  पचपन: 55,
  पचहत्तर: 75,
  iravai: 20,
  muppai: 30,
  nalabhai: 40,
  yabhai: 50,
  aravai: 60,
  one: 1,
  ek: 1,
  okati: 1,
  ఒకటి: 1,
  एक: 1,
  two: 2,
  do: 2,
  rendu: 2,
  రెండు: 2,
  दो: 2,
  three: 3,
  teen: 3,
  moodu: 3,
  మూడు: 3,
  तीन: 3,
  four: 4,
  char: 4,
  chaar: 4,
  naalugu: 4,
  నాలుగు: 4,
  चार: 4,
  five: 5,
  paanch: 5,
  panch: 5,
  aidu: 5,
  ఐదు: 5,
  पांच: 5,
  पाँच: 5,
  six: 6,
  chhe: 6,
  aaru: 6,
  ఆరు: 6,
  छह: 6,
  seven: 7,
  saat: 7,
  edu: 7,
  ఏడు: 7,
  सात: 7,
  eight: 8,
  aath: 8,
  enimidi: 8,
  ఎనిమిది: 8,
  आठ: 8,
  nine: 9,
  nau: 9,
  tommidi: 9,
  తొమ్మిది: 9,
  नौ: 9,
  ten: 10,
  das: 10,
  padi: 10,
  పది: 10,
  दस: 10,
};
const MULT: Record<string, number> = {
  crore: 10000000,
  crores: 10000000,
  karod: 10000000,
  करोड़: 10000000,
  కోటి: 10000000,
  కోట్లు: 10000000,
  వందల: 100,
  వేల: 1000,
  lakh: 100000,
  lakhs: 100000,
  lac: 100000,
  లక్ష: 100000,
  లక్షలు: 100000,
  लाख: 100000,
  hundred: 100,
  sau: 100,
  vanda: 100,
  vandalu: 100,
  vandha: 100,
  వంద: 100,
  వందలు: 100,
  सौ: 100,
  thousand: 1000,
  hazaar: 1000,
  hazar: 1000,
  hajar: 1000,
  veyyi: 1000,
  veyilu: 1000,
  వెయ్యి: 1000,
  వేలు: 1000,
  हज़ार: 1000,
  हजार: 1000,
  k: 1000,
};
const DAY_WORDS = new Set([
  "din",
  "days",
  "day",
  "roju",
  "rojulu",
  "రోజులు",
  "दिन",
  "hours",
  "ghante",
  "employers",
  "people",
]);
const RX = /\d(?:[\d,]*\d)?(?:\.\d+)?|[\p{L}\p{M}']+/gu;

export function extractAmounts(clause: string): number[] {
  return amountTokens(clause).map((x) => x.paise);
}

export interface AmountToken {
  start: number;
  end: number;
  paise: number;
}

/** Consume a compound number as a whole. Separate amounts remain separate tokens. */
export function amountTokens(clause: string): AmountToken[] {
  const matches = [...clause.matchAll(RX)];
  const toks = matches.map((m) => m[0]);
  const small = (at: number): { value: number; end: number } | undefined => {
    const word = toks[at];
    if (!word) return;
    if (/^\d/.test(word))
      return { value: Number(word.replace(/,/g, "")), end: at + 1 };
    const value = UNITS[word];
    if (value === undefined) return;
    if (
      value >= 20 &&
      value % 10 === 0 &&
      UNITS[toks[at + 1]] > 0 &&
      UNITS[toks[at + 1]] < 10
    )
      return { value: value + UNITS[toks[at + 1]], end: at + 2 };
    return { value, end: at + 1 };
  };
  const skipAnd = (at: number) =>
    ["and", "aur", "మరియు", "और"].includes(toks[at]) && small(at + 1)
      ? at + 1
      : at;
  const group = (at: number): { value: number; end: number } | undefined => {
    let part = small(at);
    if (!part && MULT[toks[at]] === 100) part = { value: 1, end: at };
    if (!part) return;
    if (MULT[toks[part.end]] === 100 && part.value < 100) {
      part = { value: part.value * 100, end: part.end + 1 };
      const tail = small(skipAnd(part.end));
      if (tail && tail.value < 100 && !MULT[toks[tail.end]])
        part = { value: part.value + tail.value, end: tail.end };
    }
    return part;
  };
  const out: AmountToken[] = [];
  for (let i = 0; i < toks.length; i++) {
    let part = group(i);
    if (!part && MULT[toks[i]] >= 1000 && toks[i] !== "k")
      part = { value: 1, end: i };
    if (!part) continue;
    let total = 0,
      scale = Infinity;
    while (MULT[toks[part.end]] >= 1000 && MULT[toks[part.end]] < scale) {
      scale = MULT[toks[part.end]];
      total += part.value * scale;
      part = { value: 0, end: part.end + 1 };
      const tail = group(skipAnd(part.end));
      if (!tail || tail.value >= scale) break;
      part = tail;
    }
    const end = part.end;
    const value = total + part.value;
    if (!DAY_WORDS.has(toks[end]) && value > 0)
      out.push({
        start: matches[i].index!,
        end: matches[end - 1].index! + toks[end - 1].length,
        paise: Math.round(value * 100),
      });
    i = end - 1;
  }
  return out;
}

/** Reject unsupported financial syntax instead of silently dropping a sign or fraction. */
export function unsafeAmount(text: string): boolean {
  const amounts = amountTokens(text);
  return (
    /[$€£%]|\b(?:usd|eur|gbp|dollars?)\b|\b(?:per|each)\s+(?:day|hour)\b|రోజుకు|ప్రతి రోజు|प्रतिदिन|प्रति दिन|(^|[^\d])\.\d/u.test(
      text,
    ) ||
    (amounts.length > 0 && /\b(?:about|around|approximately)\b/.test(text)) ||
    /[-−]\s*\d|\b(?:zero|shunya|sunna|minus|negative|half|quarter|dedh|dhai|sawa|saade|sadhe|saadhe|paune|point)\b|आधा|साढ़े|डेढ़|ढाई|शून्य|సున్నా|పావు/u.test(
      text,
    ) ||
    amounts.some((x) => !Number.isSafeInteger(x.paise)) ||
    [...text.matchAll(/\d(?:[\d,]*\d)?(?:\.\d+)?/g)].some(([n]) => {
      const [whole, fraction] = n.split(".");
      return (
        (fraction?.length ?? 0) > 2 ||
        (whole.includes(",") &&
          !/^\d{1,3}(?:,\d{3})+$|^\d{1,2}(?:,\d{2})*,\d{3}$/.test(whole))
      );
    })
  );
}

export function normaliseAmounts(text: string): string {
  for (const token of amountTokens(text).reverse())
    text =
      text.slice(0, token.start) + token.paise / 100 + text.slice(token.end);
  return text;
}

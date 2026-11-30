/** Text normalisation shared by the parser: digits, transliteration, tokenising, keyword matching. */
const DEV0 = 0x966,
  TEL0 = 0xc66;

const TRANSLIT: [RegExp, string][] = [
  [/(?<![\p{L}\p{M}])గారి(?![\p{L}\p{M}])/gu, "gari"],
  [/(?<![\p{L}\p{M}])గారు(?![\p{L}\p{M}])/gu, "garu"],
  [/(?<![\p{L}\p{M}])जी(?![\p{L}\p{M}])/gu, "ji"],
];

export function norm(s: string): string {
  let t = s.toLowerCase().normalize("NFC");
  t = t
    .replace(/[\u0966-\u096f]/g, (c) => String(c.charCodeAt(0) - DEV0))
    .replace(/[\u0c66-\u0c6f]/g, (c) => String(c.charCodeAt(0) - TEL0))
    .replace(/[’‘`]/g, "'")
    .replace(
      /₹|\brs\b\.?|\brupees?\b|\brupaye\b|\brupayalu\b|రూపాయలు|रुपये|रुपए/g,
      " ",
    );
  for (const [re, to] of TRANSLIT) t = t.replace(re, to);
  return t.replace(/\s+/g, " ").trim();
}

export const tokens = (t: string): string[] =>
  t.split(/[^\p{L}\p{M}\p{N}']+/u).filter(Boolean);

/** Short Latin words must match a whole token; long or non-Latin phrases match as substrings. */
export function hasAny(t: string, toks: string[], words: string[]): boolean {
  const set = new Set(toks);
  return words.some((w) =>
    /[^\x00-\x7f]/.test(w) || w.length >= 5 || w.includes(" ")
      ? t.includes(w)
      : set.has(w),
  );
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array(b.length).fill(0),
  ]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return dp[a.length][b.length];
}

export const WORDS = {
  yes: [
    "yes",
    "yeah",
    "yep",
    "ok",
    "okay",
    "correct",
    "right",
    "sahi",
    "theek",
    "haan",
    "haa",
    "han",
    "avunu",
    "avnu",
    "sare",
    "అవును",
    "హా",
    "సరే",
    "हाँ",
    "हां",
    "सही",
    "ठीक",
  ],
  no: [
    "no",
    "nahi",
    "nahin",
    "kaadu",
    "kadu",
    "galat",
    "wrong",
    "కాదు",
    "తప్పు",
    "नहीं",
    "गलत",
  ],
  cancel: [
    "cancel",
    "stop",
    "raddu",
    "vaddu",
    "రద్దు",
    "వద్దు",
    "रद्द",
    "रहने दो",
    "rehne do",
    "chhod do",
  ],
  repeat: [
    "repeat",
    "say again",
    "malli cheppu",
    "phir se",
    "dobara",
    "మళ్ళీ",
    "మళ్లీ",
    "फिर से",
    "दोबारा",
  ],
  statement: [
    "statement",
    "hisab",
    "lekka",
    "pdf",
    "స్టేట్మెంట్",
    "स्टेटमेंट",
    "హిసాబ్",
    "हिसाब",
  ],
  balance: [
    "baaki",
    "baki",
    "balance",
    "kitna",
    "entha",
    "how much",
    "mottham",
    "still needs",
    "owes",
    "owe",
    "raavali",
    "ravali",
    "pending",
    "who still",
    "బాకీ",
    "రావాలి",
    "बाकी",
    "कितना",
    "ఎంత",
  ],
  pay: [
    "paid",
    "gave me",
    "transferred",
    "deposited",
    "received",
    "paid me",
    "got",
    "mile",
    "mila",
    "diye",
    "diya",
    "icharu",
    "ichaaru",
    "ichadu",
    "ichar",
    "teesukunnanu",
    "teesukunna",
    "tisukunna",
    "తీసుకున్న",
    "ఇచ్చారు",
    "ఇచ్చాడు",
    "ఇచ్చింది",
    "मिले",
    "मिला",
    "दिए",
    "दिया",
    "payment",
    "advance",
  ],
  work: [
    "earned",
    "earnings",
    "wages",
    "salary",
    "work",
    "worked",
    "kaam",
    "काम",
    "pani",
    "పని",
    "cleaning",
    "cleaned",
    "cooking",
    "cooked",
    "drove",
    "driving",
    "duty",
    "chesanu",
    "kiya",
    "kiye",
    "చేశాను",
    "చేసాను",
  ],
  pending: [
    "pending",
    "baaki",
    "baki",
    "bakaya",
    "not yet",
    "still",
    "inka",
    "బాకీ",
    "ఇంకా",
    "बाकी",
    "अभी",
  ],
  negation: [
    "didn't receive",
    "didnt receive",
    "did not receive",
    "not received",
    "haven't received",
    "not paid",
    "unpaid",
    "nahi mila",
    "nahin mila",
    "nahi mile",
    "nahin mile",
    "nahi diya",
    "nahi diye",
    "raledu",
    "ivvaledu",
    "ivvaledhu",
    "icharu ledu",
    "రాలేదు",
    "ఇవ్వలేదు",
    "नहीं मिला",
    "नहीं मिले",
    "नहीं दिया",
  ],
  today: [
    "today",
    "aaj",
    "ivala",
    "ivvala",
    "ee roju",
    "ఈరోజు",
    "ఇవాళ",
    "ఈ రోజు",
    "आज",
  ],
  yesterday: ["yesterday", "ninna", "నిన్న"],
  week: ["this week", "ee vaaram", "is hafte", "ఈ వారం", "इस हफ्ते", "इस सप्ताह"],
  first: ["first", "1", "okati", "pehla", "pahla", "మొదటి", "पहला"],
  second: ["second", "2", "rendu", "doosra", "రెండు"],
};

export function isStandaloneApproval(text: string): boolean {
  const normalized = text.toLowerCase().normalize("NFC").trim().replace(/[.!।]+$/u, "").trim();
  return WORDS.yes.includes(normalized) ||
    /^(?:(?:yes|yeah|yep)[,\s]+)?(?:that['’]s|that is|it['’]s|it is) (?:correct|right)$/.test(normalized);
}

export const WORK_LABELS: [string[], string][] = [
  [
    ["clean", "jhadu", "safai", "pocha", "శుభ్ర", "సాఫ్", "सफाई", "पोछा"],
    "Cleaning",
  ],
  [["cook", "vanta", "khana", "వంట", "खाना", "खाना बनाया"], "Cooking"],
  [["driv", "driver", "డ్రైవ", "ड्राइव"], "Driving"],
];

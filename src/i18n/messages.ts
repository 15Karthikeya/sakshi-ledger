import { shortDate } from "../domain/dates";
import { formatINR as R } from "../domain/money";
import type { BalanceSummary, Lang } from "../domain/types";

export interface DraftFacts {
  name: string;
  earned?: number;
  paid?: number;
  delta: number;
  date: string;
  today: string;
  yesterday: string;
}

export interface Messages {
  invalidAmount(): string;
  confirm(d: DraftFacts): string;
  askEmployer(): string;
  askAdd(name: string): string;
  askPick(names: string[]): string;
  askKind(a: number): string;
  askAmount(): string;
  askChange(): string;
  saved(explain: string): string;
  nothing(): string;
  cancelled(): string;
  duplicate(a: number, name: string, date: string): string;
  dupSkipped(): string;
  negated(): string;
  unknown(): string;
  extra(): string;
  statementReady(name: string): string;
  weekEarned(a: number): string;
  none(): string;
  error(): string;
  explain(name: string, s: BalanceSummary): string;
  totalOwed(total: number, names: string[]): string;
  allSettled(): string;
}

function dateWord(
  l: Lang,
  d: DraftFacts | { date: string; today: string; yesterday: string },
) {
  if (d.date === d.today)
    return { "te-IN": "ఈరోజు", "hi-IN": "आज", "en-IN": "today" }[l];
  if (d.date === d.yesterday)
    return { "te-IN": "నిన్న", "hi-IN": "बीते कल", "en-IN": "yesterday" }[l];
  return shortDate(d.date, l);
}

const te: Messages = {
  invalidAmount: () =>
    "మొత్తం స్పష్టంగా అర్థం కాలేదు. సున్నా కంటే ఎక్కువ మొత్తాన్ని అంకెల్లో టైప్ చేయండి. ఏమీ సేవ్ కాలేదు.",
  confirm: (d) => {
    const parts = [
      d.earned !== undefined && `₹${d.earned / 100} పని`,
      d.paid !== undefined && `₹${d.paid / 100} తీసుకున్నారు`,
    ]
      .filter(Boolean)
      .join(", ");
    const tail =
      d.delta > 0
        ? `బాకీ ${R(d.delta)}`
        : d.delta < 0
          ? `అడ్వాన్స్ ${R(-d.delta)}`
          : "లెక్క సరి";
    return `${d.name} గారు, ${parts}, ${tail}. ${dateWord("te-IN", d)}. సరైనదేనా?`;
  },
  askEmployer: () => "ఏ యజమాని దగ్గర?",
  askAdd: (n) => `${n} కొత్త యజమానా? జోడించమంటారా?`,
  askPick: (names) => `ఏ వారు? ${names.join(" లేదా ")}?`,
  askKind: (a) => `${R(a)} డబ్బులు వచ్చాయా, లేక ఇంకా బాకీనా?`,
  askAmount: () => "ఎంత మొత్తం?",
  askChange: () => "ఏమి మార్చాలి? యజమాని, మొత్తం, లేదా తేదీ?",
  saved: (e) => `సేవ్ చేశాను. ${e}`,
  nothing: () => "సేవ్ చేయడానికి ఏమీ లేదు.",
  cancelled: () => "రద్దు చేశాను.",
  duplicate: (a, n, d) =>
    `${d} ${n} గారి దగ్గర ${R(a)} ఇప్పటికే రాశారు. అదే ఎంట్రీనా, ఇంకొకటా, సరిచేయాలా, లేదా రద్దు?`,
  dupSkipped: () => "సరే, సేవ్ చేయలేదు.",
  negated: () => "సరే, చెల్లింపుగా నమోదు చేయలేదు. ఏమీ సేవ్ కాలేదు.",
  unknown: () => "అర్థం కాలేదు. మళ్ళీ చెప్పండి.",
  extra: () => "ఎక్కువ మొత్తాలు విన్నాను. పని మరియు చెల్లింపు విడివిడిగా చెప్పండి.",
  statementReady: (n) => `${n} గారి స్టేట్మెంట్ సిద్ధంగా ఉంది.`,
  weekEarned: (a) => `ఈ వారం ${R(a)} సంపాదించారు.`,
  none: () => "ఇంకా రికార్డులు లేవు.",
  error: () => "సమస్య వచ్చింది. మళ్ళీ ప్రయత్నించండి.",
  explain: (n, s) =>
    s.kind === "ADVANCE"
      ? `${n} గారికి ${R(s.earnedPaise)} పని చేశారు. ${R(s.receivedPaise)} తీసుకున్నారు. ${R(s.displayPaise)} అడ్వాన్స్ ఉంది.`
      : `${n} గారి దగ్గర ${R(s.earnedPaise)} పని చేశారు. ${R(s.receivedPaise)} తీసుకున్నారు. ${s.kind === "SETTLED" ? "లెక్క సరిపోయింది." : `ఇంకా ${R(s.displayPaise)} రావాలి.`}`,
  totalOwed: (t, names) => `మొత్తం ${R(t)} రావాలి. ${names.join(", ")} నుండి.`,
  allSettled: () => "ఎవరూ మీకు బాకీ లేరు.",
};

const hi: Messages = {
  invalidAmount: () =>
    "रकम साफ़ समझ नहीं आई। शून्य से बड़ी रकम अंकों में लिखिए। कुछ सेव नहीं हुआ।",
  confirm: (d) => {
    const parts = [
      d.earned !== undefined && `₹${d.earned / 100} का काम`,
      d.paid !== undefined && `₹${d.paid / 100} मिले`,
    ]
      .filter(Boolean)
      .join(", ");
    const tail =
      d.delta > 0
        ? `बाकी ${R(d.delta)}`
        : d.delta < 0
          ? `एडवांस ${R(-d.delta)}`
          : "हिसाब बराबर";
    return `${d.name} जी, ${parts}, ${tail}. ${dateWord("hi-IN", d)}. सही है?`;
  },
  askEmployer: () => "किसके यहाँ?",
  askAdd: (n) => `${n} नए मालिक हैं? जोड़ दूँ?`,
  askPick: (names) => `कौन से? ${names.join(" या ")}?`,
  askKind: (a) => `${R(a)} मिल गए, या अभी बाकी हैं?`,
  askAmount: () => "कितने रुपये?",
  askChange: () => "क्या बदलना है? मालिक, रकम, या तारीख?",
  saved: (e) => `सेव कर दिया. ${e}`,
  nothing: () => "सेव करने के लिए कुछ नहीं है.",
  cancelled: () => "रद्द कर दिया.",
  duplicate: (a, n, d) =>
    `${d} ${n} जी के यहाँ ${R(a)} पहले से दर्ज है. वही एंट्री है, दूसरी है, सुधारना है, या रद्द?`,
  dupSkipped: () => "ठीक है, सेव नहीं किया.",
  negated: () => "ठीक है, भुगतान के रूप में दर्ज नहीं किया. कुछ सेव नहीं हुआ.",
  unknown: () => "समझ नहीं आया. फिर से बोलिए.",
  extra: () => "कई रकम सुनीं. काम और भुगतान अलग-अलग बताइए.",
  statementReady: (n) => `${n} जी का स्टेटमेंट तैयार है.`,
  weekEarned: (a) => `इस हफ्ते ${R(a)} कमाए.`,
  none: () => "अभी कोई रिकॉर्ड नहीं है.",
  error: () => "कुछ गड़बड़ हुई. फिर से कोशिश कीजिए.",
  explain: (n, s) =>
    s.kind === "ADVANCE"
      ? `${n} जी के यहाँ ${R(s.earnedPaise)} का काम किया. ${R(s.receivedPaise)} मिले. ${R(s.displayPaise)} एडवांस है.`
      : `${n} जी के यहाँ ${R(s.earnedPaise)} का काम किया. ${R(s.receivedPaise)} मिले. ${s.kind === "SETTLED" ? "हिसाब बराबर है." : `अभी ${R(s.displayPaise)} बाकी हैं.`}`,
  totalOwed: (t, names) => `कुल ${R(t)} बाकी हैं. ${names.join(", ")} से.`,
  allSettled: () => "किसी का कुछ बाकी नहीं है.",
};

const en: Messages = {
  invalidAmount: () =>
    "I could not safely read that amount. Type a positive amount in digits. Nothing was saved.",
  confirm: (d) => {
    const parts = [
      d.earned !== undefined && `${R(d.earned)} work`,
      d.paid !== undefined && `${R(d.paid)} received`,
    ]
      .filter(Boolean)
      .join(", ");
    const tail =
      d.delta > 0
        ? `${R(d.delta)} pending`
        : d.delta < 0
          ? `${R(-d.delta)} advance`
          : "settled";
    return `${d.name}: ${parts}, ${tail}, ${dateWord("en-IN", d)}. Is that correct?`;
  },
  askEmployer: () => "Which employer?",
  askAdd: (n) => `${n} is new. Add this person?`,
  askPick: (names) => `Which one? ${names.join(" or ")}?`,
  askKind: (a) => `Did you receive ${R(a)}, or is it still pending?`,
  askAmount: () => "How much?",
  askChange: () => "What should I change? Employer, amount, or date?",
  saved: (e) => `Saved. ${e}`,
  nothing: () => "There is nothing to save.",
  cancelled: () => "Cancelled.",
  duplicate: (a, n, d) =>
    `You already recorded ${R(a)} from ${n} ${d}. Is this the same entry, another one, a correction, or cancel?`,
  dupSkipped: () => "Okay, not saved.",
  negated: () => "Okay, I did not record a payment. Nothing was saved.",
  unknown: () => "Sorry, I did not understand. Please say it again.",
  extra: () =>
    "I heard more amounts than I could place. Please say the work and the payment separately.",
  statementReady: (n) => `Statement for ${n} is ready.`,
  weekEarned: (a) => `You earned ${R(a)} this week.`,
  none: () => "No records yet.",
  error: () => "Something went wrong. Please try again.",
  explain: (n, s) =>
    s.kind === "ADVANCE"
      ? `${n}: you worked ${R(s.earnedPaise)} and received ${R(s.receivedPaise)}. ${R(s.displayPaise)} is an advance.`
      : `${n}: you worked ${R(s.earnedPaise)} and received ${R(s.receivedPaise)}. ${s.kind === "SETTLED" ? "All settled." : `${R(s.displayPaise)} is still pending.`}`,
  totalOwed: (t, names) =>
    `${R(t)} is pending in total, from ${names.join(", ")}.`,
  allSettled: () => "Nobody owes you anything.",
};

export const messages = (l: Lang): Messages =>
  ({ "te-IN": te, "hi-IN": hi, "en-IN": en })[l];

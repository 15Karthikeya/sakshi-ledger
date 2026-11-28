/** Extract amounts (in paise) from a clause: digits, Indian grouping, "5k", and Telugu/Hindi/English number words. */
const UNITS: Record<string, number> = {
  one: 1, ek: 1, okati: 1, ఒకటి: 1, एक: 1, two: 2, do: 2, rendu: 2, రెండు: 2, दो: 2, three: 3, teen: 3, moodu: 3, మూడు: 3, तीन: 3,
  four: 4, char: 4, chaar: 4, naalugu: 4, నాలుగు: 4, चार: 4, five: 5, paanch: 5, panch: 5, aidu: 5, ఐదు: 5, पांच: 5, पाँच: 5,
  six: 6, chhe: 6, aaru: 6, ఆరు: 6, छह: 6, seven: 7, saat: 7, edu: 7, ఏడు: 7, सात: 7, eight: 8, aath: 8, enimidi: 8, ఎనిమిది: 8, आठ: 8,
  nine: 9, nau: 9, tommidi: 9, తొమ్మిది: 9, नौ: 9, ten: 10, das: 10, padi: 10, పది: 10, दस: 10,
};
const MULT: Record<string, number> = {
  hundred: 100, sau: 100, vanda: 100, vandalu: 100, vandha: 100, వంద: 100, వందలు: 100, सौ: 100,
  thousand: 1000, hazaar: 1000, hazar: 1000, hajar: 1000, veyyi: 1000, veyilu: 1000, వెయ్యి: 1000, వేలు: 1000, हज़ार: 1000, हजार: 1000, k: 1000,
};
const DAY_WORDS = new Set(["din", "days", "day", "roju", "rojulu", "రోజులు", "दिन", "hours", "ghante", "employers", "people"]);
const RX = /\d[\d,]*(?:\.\d+)?|[\p{L}\p{M}']+/gu;

export function extractAmounts(clause: string): number[] {
  const toks = [...clause.matchAll(RX)].map((m) => m[0]);
  const out: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    const next = toks[i + 1];
    let v: number | undefined;
    if (/^\d/.test(tk)) {
      if (next && DAY_WORDS.has(next)) continue;
      v = parseFloat(tk.replace(/,/g, ""));
      if (next && MULT[next]) { v *= MULT[next]; i++; }
    } else if (UNITS[tk] !== undefined && next && MULT[next] && next !== "k") {
      v = UNITS[tk] * MULT[next];
      i++;
    } else if (MULT[tk] && tk !== "k") {
      v = MULT[tk];
    }
    if (v && v > 0) out.push(Math.round(v * 100));
  }
  return out;
}

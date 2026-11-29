// Script-level consonant folds, not a list of demo employer names. Used only
// to offer notebook candidates; collisions are deliberately left ambiguous.
const groups: [string, string][] = [
  ["कखకఖ", "k"],
  ["गघగఘ", "g"],
  ["ङఙ", "n"],
  ["चछచఛ", "ch"],
  ["जझజఝ", "j"],
  ["ञఞ", "n"],
  ["टठतथటఠతథ", "t"],
  ["डढदधడఢదధ", "d"],
  ["णनణన", "n"],
  ["पफపఫ", "p"],
  ["बभబభ", "b"],
  ["मమ", "m"],
  ["यయ", "y"],
  ["रऱరఱ", "r"],
  ["लळలళ", "l"],
  ["वవ", "v"],
  ["शषశష", "sh"],
  ["सస", "s"],
  ["हహ", "h"],
];
const folds = new Map(
  groups.flatMap(([chars, value]) =>
    [...chars].map((char) => [char, value] as const),
  ),
);
export function nameSound(text: string) {
  return [...text.normalize("NFD").toLowerCase()]
    .map((char) => folds.get(char) ?? (/[a-z]/.test(char) ? char : ""))
    .join("")
    .replace(/w/g, "v")
    .replace(/[aeiouy]/g, "")
    .replace(/(.)\1+/g, "$1");
}

/** All money is integer paise. Never floats, never an LLM. */
export const toPaise = (rupees: number) => Math.round(rupees * 100);

export function formatINR(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const s = (abs / 100).toLocaleString("en-IN", { minimumFractionDigits: abs % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `${neg ? "−" : ""}₹${s}`;
}

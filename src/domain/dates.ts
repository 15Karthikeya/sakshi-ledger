import type { Lang } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1900 || y > 9999) return false;
  return isoDate(new Date(y, m - 1, d, 12)) === value;
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
export function shortDate(iso: string, lang: Lang = "en-IN"): string {
  if (!validDate(iso)) return iso;
  return new Intl.DateTimeFormat(lang, {
    day: "numeric",
    month: "short",
  }).format(new Date(`${iso}T12:00:00`));
}

import { addDays } from "./dates";
import { columnsOf, indexById, summarize } from "./ledger";
import { formatINR } from "./money";
import { displayName, type Employer, type Transaction } from "./types";
import type { Lang } from "./types";
import { ui, workLabel } from "../i18n/ui";

export const DISCLAIMER =
  "Worker-Maintained Record. This record has not necessarily been verified by the employer.";

export interface StatementRow {
  date: string;
  description: string;
  earnedPaise: number | null;
  receivedPaise: number | null;
  balancePaise: number;
  note?: string;
}
export interface Statement {
  lang: Lang;
  workerName: string;
  employer: Employer;
  from: string;
  to: string;
  generatedOn: string;
  openingPaise: number;
  closingPaise: number;
  totalEarnedPaise: number;
  totalReceivedPaise: number;
  rows: StatementRow[];
  disclaimer: string;
}

export function defaultRange(
  txs: Transaction[],
  employerId: string,
  today: string,
) {
  const dates = txs
    .filter((t) => t.employerId === employerId)
    .map((t) => t.effectiveDate)
    .sort();
  return { from: dates[0] ?? today, to: today };
}

export function buildStatement(i: {
  txs: Transaction[];
  employer: Employer;
  workerName: string;
  from: string;
  to: string;
  generatedOn: string;
  lang?: Lang;
}): Statement {
  const { txs, employer, from, to } = i;
  const lang = i.lang ?? "en-IN",
    t = ui(lang);
  const byId = indexById(txs);
  const mine = txs.filter((t) => t.employerId === employer.id);
  const opening = summarize(txs, {
    employerId: employer.id,
    to: addDays(from, -1),
  }).balancePaise;
  const inRange = mine
    .filter((t) => t.effectiveDate >= from && t.effectiveDate <= to)
    .sort(
      (a, b) =>
        a.effectiveDate.localeCompare(b.effectiveDate) ||
        a.createdAt.localeCompare(b.createdAt),
    );

  let running = opening,
    te = 0,
    tr = 0;
  const label = (x: Transaction) =>
    x.type === "PAYMENT_RECEIVED"
      ? t("Payment received")
      : x.type === "CORRECTION"
        ? t("Correction")
        : workLabel(lang, x.work || "Work");
  const rows: StatementRow[] = inRange.map((t) => {
    const c = columnsOf(t, byId);
    running += c.earned - c.received;
    te += c.earned;
    tr += c.received;
    const orig =
      t.type === "REVERSAL" && t.correctsId
        ? byId.get(t.correctsId)
        : undefined;
    return {
      date: t.effectiveDate,
      description:
        t.type === "REVERSAL"
          ? `${ui(lang)("Reversal")}: ${orig ? label(orig) : "—"}`
          : label(t),
      earnedPaise: c.earned !== 0 ? c.earned : null,
      receivedPaise: c.received !== 0 ? c.received : null,
      balancePaise: running,
      note:
        t.type === "REVERSAL" || t.type === "CORRECTION"
          ? "Correction"
          : undefined,
    };
  });
  return {
    lang,
    workerName: i.workerName,
    employer,
    from,
    to,
    generatedOn: i.generatedOn,
    openingPaise: opening,
    closingPaise: running,
    totalEarnedPaise: te,
    totalReceivedPaise: tr,
    rows,
    disclaimer: lang === "en-IN" ? DISCLAIMER : t("Worker notice"),
  };
}

export function statementToText(s: Statement): string {
  const t = ui(s.lang);
  const cell = (n: number | null) => (n === null ? "—" : formatINR(n));
  return [
    `${t("Wage statement")} — ${displayName(s.employer)}`,
    `${t("Worker")}: ${s.workerName}`,
    `${t("Period")}: ${s.from} – ${s.to}`,
    `${t("Opening balance")}: ${formatINR(s.openingPaise)}`,
    ...s.rows.map(
      (r) =>
        `${r.date} | ${r.description} | ${t("Earned")} ${cell(r.earnedPaise)} | ${t("Received")} ${cell(r.receivedPaise)} | ${t("Balance")} ${formatINR(r.balancePaise)}`,
    ),
    `${t("Period earned")}: ${formatINR(s.totalEarnedPaise)}`,
    `${t("Period received")}: ${formatINR(s.totalReceivedPaise)}`,
    `${t("Closing balance")}: ${balanceText(s.closingPaise, s.lang)}`,
    `${t("Generated on")}: ${s.generatedOn}`,
    s.disclaimer,
  ].join("\n");
}

export function balanceText(paise: number, lang: Lang): string {
  const t = ui(lang);
  return paise === 0
    ? t("Settled")
    : `${formatINR(Math.abs(paise))} ${t(paise < 0 ? "Advance" : "Pending")}`;
}

/** Read exactly the same opening, period totals and closing as the displayed statement. */
export function statementToSpeech(s: Statement): string {
  const t = ui(s.lang);
  return `${displayName(s.employer)}. ${t("Period")}: ${s.from}, ${s.to}. ${t("Opening balance")}: ${formatINR(s.openingPaise)}. ${t("Period earned")}: ${formatINR(s.totalEarnedPaise)}. ${t("Period received")}: ${formatINR(s.totalReceivedPaise)}. ${t("Closing balance")}: ${balanceText(s.closingPaise, s.lang)}.`;
}

export const whatsappUrl = (text: string) =>
  `https://wa.me/?text=${encodeURIComponent(text)}`;

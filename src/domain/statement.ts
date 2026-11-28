import { addDays } from "./dates";
import { columnsOf, indexById, summarize } from "./ledger";
import { formatINR } from "./money";
import { displayName, type Employer, type Transaction } from "./types";

export const DISCLAIMER = "Worker-Maintained Record. This record has not necessarily been verified by the employer.";

export interface StatementRow {
  date: string; description: string; earnedPaise: number | null; receivedPaise: number | null; balancePaise: number; note?: string;
}
export interface Statement {
  workerName: string; employer: Employer; from: string; to: string; generatedOn: string;
  openingPaise: number; closingPaise: number; totalEarnedPaise: number; totalReceivedPaise: number;
  rows: StatementRow[]; disclaimer: string;
}

export function defaultRange(txs: Transaction[], employerId: string, today: string) {
  const dates = txs.filter((t) => t.employerId === employerId).map((t) => t.effectiveDate).sort();
  return { from: dates[0] ?? today, to: today };
}

export function buildStatement(i: { txs: Transaction[]; employer: Employer; workerName: string; from: string; to: string; generatedOn: string }): Statement {
  const { txs, employer, from, to } = i;
  const byId = indexById(txs);
  const mine = txs.filter((t) => t.employerId === employer.id);
  const opening = summarize(txs, { employerId: employer.id, to: addDays(from, -1) }).balancePaise;
  const inRange = mine
    .filter((t) => t.effectiveDate >= from && t.effectiveDate <= to)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.createdAt.localeCompare(b.createdAt));

  let running = opening, te = 0, tr = 0;
  const label = (x: Transaction) => (x.type === "PAYMENT_RECEIVED" ? "Payment received" : x.type === "CORRECTION" ? "Correction" : x.work || "Work");
  const rows: StatementRow[] = inRange.map((t) => {
    const c = columnsOf(t, byId);
    running += c.earned - c.received;
    te += c.earned; tr += c.received;
    const orig = t.type === "REVERSAL" && t.correctsId ? byId.get(t.correctsId) : undefined;
    return {
      date: t.effectiveDate,
      description: t.type === "REVERSAL" ? `Reversed: ${orig ? label(orig) : "entry"}` : label(t),
      earnedPaise: c.earned !== 0 ? c.earned : null,
      receivedPaise: c.received !== 0 ? c.received : null,
      balancePaise: running,
      note: t.type === "REVERSAL" || t.type === "CORRECTION" ? "Correction" : undefined,
    };
  });
  return { workerName: i.workerName, employer, from, to, generatedOn: i.generatedOn, openingPaise: opening, closingPaise: running,
    totalEarnedPaise: te, totalReceivedPaise: tr, rows, disclaimer: DISCLAIMER };
}

export function statementToText(s: Statement): string {
  const cell = (n: number | null) => (n === null ? "—" : formatINR(n));
  return [
    `Wage statement — ${displayName(s.employer)}`,
    `Worker: ${s.workerName}`,
    `Period: ${s.from} to ${s.to}`,
    `Opening balance: ${formatINR(s.openingPaise)}`,
    ...s.rows.map((r) => `${r.date} | ${r.description} | Earned ${cell(r.earnedPaise)} | Received ${cell(r.receivedPaise)} | Balance ${formatINR(r.balancePaise)}`),
    `Total earned: ${formatINR(s.totalEarnedPaise)}`,
    `Total received: ${formatINR(s.totalReceivedPaise)}`,
    `Closing balance: ${formatINR(s.closingPaise)}${s.closingPaise < 0 ? " (advance)" : s.closingPaise === 0 ? " (settled)" : " (pending)"}`,
    `Generated on ${s.generatedOn}`,
    s.disclaimer,
  ].join("\n");
}

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

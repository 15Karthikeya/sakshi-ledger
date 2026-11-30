import type { BalanceSummary, Employer, Transaction } from "./types";

export interface LedgerRepository {
  withExclusiveWrite?<T>(write: () => Promise<T>): Promise<T>;
  listTransactions(): Promise<Transaction[]>;
  /** Atomic across financial rows and an optional new employer. Returns "DUPLICATE" if a transaction id exists. */
  addTransactions(txs: Transaction[], employer?: Employer): Promise<"ADDED" | "DUPLICATE">;
  listEmployers(): Promise<Employer[]>;
  saveEmployer(e: Employer): Promise<void>;
  updateEmployer(
    id: string,
    update: (current: Employer) => Employer,
  ): Promise<void>;
  clearAll(): Promise<void>;
}

type ById = Map<string, Transaction>;
export const indexById = (txs: Transaction[]): ById =>
  new Map(txs.map((t) => [t.id, t]));

/** Signed earned/received columns for one transaction. */
export function columnsOf(
  tx: Transaction,
  byId: ById,
): { earned: number; received: number } {
  let base = tx;
  let sign = 1;
  if (tx.type === "REVERSAL") {
    const o = tx.correctsId ? byId.get(tx.correctsId) : undefined;
    if (!o || o.type === "REVERSAL") return { earned: 0, received: 0 };
    base = o;
    sign = -1;
  }
  if (base.type === "PAYMENT_RECEIVED")
    return { earned: 0, received: sign * base.amountPaise };
  return { earned: sign * base.amountPaise, received: 0 }; // WORK_LOGGED or CORRECTION
}

export function classify(balance: number) {
  return {
    balancePaise: balance,
    displayPaise: Math.abs(balance),
    kind:
      balance > 0
        ? ("OUTSTANDING" as const)
        : balance < 0
          ? ("ADVANCE" as const)
          : ("SETTLED" as const),
  };
}

export interface SummaryFilter {
  employerId?: string;
  from?: string;
  to?: string;
}

/** Balance = total earnings − total payments (incl. corrections/reversals). Pure TypeScript. */
export function summarize(
  txs: Transaction[],
  f: SummaryFilter = {},
): BalanceSummary {
  const byId = indexById(txs);
  let earned = 0;
  let received = 0;
  for (const t of txs) {
    if (f.employerId && t.employerId !== f.employerId) continue;
    if (f.from && t.effectiveDate < f.from) continue;
    if (f.to && t.effectiveDate > f.to) continue;
    const c = columnsOf(t, byId);
    earned += c.earned;
    received += c.received;
    if (
      !Number.isSafeInteger(earned) ||
      !Number.isSafeInteger(received) ||
      !Number.isSafeInteger(earned - received)
    )
      throw new Error("Ledger exceeds safe money range");
  }
  return {
    earnedPaise: earned,
    receivedPaise: received,
    ...classify(earned - received),
  };
}

export interface DuplicateProbe {
  employerId: string;
  type: "WORK_LOGGED" | "PAYMENT_RECEIVED";
  amountPaise: number;
  effectiveDate: string;
}

/** Same employer + date + type + amount, not already reversed. Never auto-rejects: caller asks the worker. */
export function findDuplicates(
  txs: Transaction[],
  p: DuplicateProbe,
): Transaction[] {
  const reversed = new Set(
    txs.filter((t) => t.type === "REVERSAL").map((t) => t.correctsId),
  );
  return txs.filter(
    (t) =>
      t.employerId === p.employerId &&
      t.type === p.type &&
      t.amountPaise === p.amountPaise &&
      t.effectiveDate === p.effectiveDate &&
      !reversed.has(t.id),
  );
}

export type Lang = "te-IN" | "hi-IN" | "en-IN";
export type TransactionType = "WORK_LOGGED" | "PAYMENT_RECEIVED" | "CORRECTION" | "REVERSAL";
export type BalanceKind = "OUTSTANDING" | "SETTLED" | "ADVANCE";

export interface Employer { id: string; name: string; aliases: string[]; label?: string }

/** Append-only. CORRECTION.amountPaise is a signed delta to *earnings*. REVERSAL cancels `correctsId`. */
export interface Transaction {
  id: string;
  employerId: string;
  type: TransactionType;
  amountPaise: number; // integer paise
  work?: string;
  effectiveDate: string; // YYYY-MM-DD
  createdAt: string; // ISO timestamp
  correctsId?: string;
  commandId: string; // idempotency key
}

export interface BalanceSummary {
  earnedPaise: number;
  receivedPaise: number;
  balancePaise: number; // earned - received
  displayPaise: number; // abs(balance)
  kind: BalanceKind;
}

export const displayName = (e: Employer) => (e.label ? `${e.name} — ${e.label}` : e.name);

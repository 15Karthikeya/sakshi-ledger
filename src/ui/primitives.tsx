import type { ReactNode } from "react";
import { Inbox } from "lucide-react";

export function StatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "primary" | "received" | "pending" | "error";
}) {
  return (
    <span className={`status-badge ${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {children}
    </span>
  );
}
export function EmptyState({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Inbox aria-hidden="true" size={28} />
      <p>{title}</p>
      {children}
    </div>
  );
}
export function SummaryCard({
  label,
  value,
  tone = "neutral",
  balance = false,
  icon,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "received" | "pending";
  balance?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div className={`summary-card ${tone}`}>
      <span>{label}</span>
      {icon && <span className="summary-icon" aria-hidden="true">{icon}</span>}
      <strong className={balance ? "balance-display" : undefined}>
        {value}
      </strong>
    </div>
  );
}

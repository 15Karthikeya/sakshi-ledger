import type { RefObject } from "react";
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Pencil,
  RotateCcw,
} from "lucide-react";
import type { Lang, Transaction } from "../domain/types";
import { formatINR } from "../domain/money";
import { shortDate } from "../domain/dates";
import { balanceText } from "../domain/statement";
import { ui, workLabel } from "../i18n/ui";
import { StatusBadge } from "./primitives";

export default function TransactionDetail({
  row,
  employer,
  remaining,
  reversed,
  busy,
  error,
  lang,
  today,
  dialogRef,
  close,
  correct,
  reverse,
}: {
  row: Transaction;
  employer: string;
  remaining: number;
  reversed: boolean;
  busy: boolean;
  error: string;
  lang: Lang;
  today: string;
  dialogRef: RefObject<HTMLDialogElement>;
  close: () => void;
  correct: (form: FormData) => void;
  reverse: () => void;
}) {
  const t = ui(lang),
    received = row.type === "PAYMENT_RECEIVED";
  const kind =
    row.type === "REVERSAL"
      ? t("Reversal")
      : received
        ? t("Payment received")
        : t("Work recorded");
  return (
    <dialog
      ref={dialogRef}
      className="transaction-dialog"
      aria-labelledby="transaction-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="detail-dialog-header">
        <button
          autoFocus
          className="icon-button"
          aria-label={t("Close details")}
          onClick={close}
        >
          <ArrowLeft aria-hidden="true" size={21} />
        </button>
        <h2 id="transaction-title">{t("Transaction details")}</h2>
      </div>
      <div
        className={`transaction-overview ${received ? "received" : "pending"}`}
      >
        <StatusBadge tone={received ? "received" : "pending"}>
          {kind}
        </StatusBadge>
        <span className="transaction-symbol" aria-hidden="true">
          {received ? <ArrowDownLeft size={26} /> : <ArrowUpRight size={26} />}
        </span>
        <strong className="transaction-amount">
          {formatINR(row.amountPaise)}
        </strong>
        <p>
          <time dateTime={row.effectiveDate}>
            {shortDate(row.effectiveDate, lang)},{" "}
            {row.effectiveDate.slice(0, 4)}
          </time>
        </p>
        {reversed && <StatusBadge tone="neutral">{t("Reversal")}</StatusBadge>}
      </div>
      <dl className="detail-properties">
        <div>
          <dt>{t("Employer")}</dt>
          <dd>{employer}</dd>
        </div>
        <div>
          <dt>{t("Description")}</dt>
          <dd>{row.work ? workLabel(lang, row.work) : kind}</dd>
        </div>
        <div>
          <dt>{t("Remaining")}</dt>
          <dd>{balanceText(remaining, lang)}</dd>
        </div>
        <div>
          <dt>{t("Recorded on")}</dt>
          <dd>
            <time dateTime={row.createdAt}>
              {new Intl.DateTimeFormat(lang, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(row.createdAt))}
            </time>
          </dd>
        </div>
        <div>
          <dt>{t("Entry ID")}</dt>
          <dd className="entry-id">{row.id}</dd>
        </div>
      </dl>
      {error && (
        <p role="alert" className="error-note">
          {error}
        </p>
      )}
      {row.type !== "REVERSAL" && !reversed && (
        <section className="detail-corrections" aria-label={t("Correct")}>
          {(row.type === "WORK_LOGGED" || row.type === "PAYMENT_RECEIVED") && (
            <details>
              <summary>
                <Pencil size={17} aria-hidden="true" />
                {t("Correct")}
              </summary>
              <form
                className="correction-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  correct(new FormData(event.currentTarget));
                }}
              >
                <label className="field-label">
                  {t("Amount")} (INR)
                  <input
                    name="amount"
                    inputMode="decimal"
                    defaultValue={row.amountPaise / 100}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="field-label">
                  {t("Date")}
                  <input
                    name="date"
                    type="date"
                    max={today}
                    defaultValue={row.effectiveDate}
                    required
                    disabled={busy}
                  />
                </label>
                <button className="primary-button" disabled={busy}>
                  {t(busy ? "Waiting" : "Replace entry")}
                </button>
              </form>
            </details>
          )}
          <button disabled={busy} className="danger-button" onClick={reverse}>
            <RotateCcw size={17} aria-hidden="true" />
            {t("Reverse entry")}
          </button>
        </section>
      )}
    </dialog>
  );
}

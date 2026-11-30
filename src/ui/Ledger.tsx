import {
  Search,
  ChevronRight,
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Volume2,
  Square,
  FileText,
  NotebookTabs,
  Wallet,
} from "lucide-react";
import TransactionDetail from "./TransactionDetail";
import { EmptyState } from "./primitives";
import { useEffect, useMemo, useRef, useState } from "react";
import { columnsOf, indexById, summarize } from "../domain/ledger";
import { isoDate, shortDate, validDate } from "../domain/dates";
import {
  balanceText,
  buildStatement,
  defaultRange,
  statementToSpeech,
} from "../domain/statement";
import { formatINR, toPaise } from "../domain/money";
import { displayName } from "../domain/types";
import { ui, workLabel } from "../i18n/ui";
import { usePlayback } from "./usePlayback";
import type { Shared } from "./shared";
import PeriodPicker, { type Period } from "./PeriodPicker";

export default function Ledger({
  session,
  lang,
  employers,
  txs,
  refresh,
  kit,
  workerName,
  initialTransaction,
  onStatement,
}: Shared & { initialTransaction?: string; onStatement: (employerId: string, period: Period) => void }) {
  const t = ui(lang),
    today = isoDate(new Date());
  const [openedTransaction, setOpenedTransaction] = useState<string | null>(
    initialTransaction ?? null,
  );
  const transactionDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!openedTransaction) return;
    const dialog = transactionDialog.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, [openedTransaction]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(
    txs.find((row) => row.id === initialTransaction)?.employerId ?? null,
  );
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState({ from: "", to: today });
  const from = period.from,
    to = period.to;
  const detailRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) {
      document.querySelector("main")?.scrollTo(0, 0);
      detailRef.current?.focus({ preventScroll: true });
    }
  }, [selected]);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const valid =
    (!from || validDate(from)) &&
    (!to || validDate(to)) &&
    (!from || !to || from <= to) &&
    (!to || to <= today);
  const cards = useMemo(
    () =>
      !valid
        ? []
        : employers.map((e) => ({
            e,
            st: buildStatement({
              txs,
              employer: e,
              workerName,
              from: from || defaultRange(txs, e.id, today).from,
              to: to || today,
              generatedOn: today,
              lang,
            }),
          })),
    [employers, txs, workerName, from, to, today, lang, valid],
  );
  const byId = useMemo(() => indexById(txs), [txs]);
  const reversed = useMemo(
    () =>
      new Set(
        txs.filter((t) => t.type === "REVERSAL").map((t) => t.correctsId),
      ),
    [txs],
  );
  const playback = usePlayback(
    kit,
    lang,
    `${session.mode}:${selected}:${from}:${to}:${txs.length}`,
  );
  async function mutate(write: () => Promise<unknown>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    playback.stop();
    try {
      await write();
      await refresh();
    } catch {
      setError(t("Save error"));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function correct(transaction: (typeof txs)[number], form: FormData) {
    const amount = String(form.get("amount") ?? "").trim(),
      date = String(form.get("date") ?? "");
    if (
      !/^\d+(?:\.\d{1,2})?$/.test(amount) ||
      !Number.isSafeInteger(toPaise(Number(amount))) ||
      Number(amount) <= 0 ||
      !validDate(date) ||
      date > today
    ) {
      setError(t("Invalid entry"));
      return;
    }
    if (
      !window.confirm(
        `${t("Replace confirm")} ${formatINR(toPaise(Number(amount)))} / ${date}`,
      )
    )
      return;
    const replacement =
      transaction.type === "PAYMENT_RECEIVED"
        ? { paidPaise: toPaise(Number(amount)) }
        : { earnedPaise: toPaise(Number(amount)) };
    await mutate(() =>
      session.ledger.withExclusiveWrite(() =>
        session.ledger.commit({
          ...replacement,
          commandId: crypto.randomUUID(),
          employerId: transaction.employerId,
          date,
          work: transaction.work,
          reverseIds: [transaction.id],
        }),
      ),
    );
  }

  const selectedCard = cards.find(({ e }) => e.id === selected);
  const visibleCards = cards.filter(({ e }) =>
    displayName(e).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  const lifetimeOwed = employers.reduce(
    (sum, e) =>
      sum + Math.max(0, summarize(txs, { employerId: e.id, to }).balancePaise),
    0,
  );
  const timeline = selectedCard
    ? txs
        .filter(
          (row) =>
            row.employerId === selected &&
            row.effectiveDate >= selectedCard.st.from &&
            row.effectiveDate <= selectedCard.st.to,
        )
        .sort(
          (a, b) =>
            a.effectiveDate.localeCompare(b.effectiveDate) ||
            a.createdAt.localeCompare(b.createdAt),
        )
    : [];
  let running = selectedCard?.st.openingPaise ?? 0;
  const balances = new Map<string, number>();
  for (const row of timeline) {
    const c = columnsOf(row, byId);
    running += c.earned - c.received;
    balances.set(row.id, running);
  }
  const earliestAll = txs.map((row) => row.effectiveDate).sort()[0] ?? today;
  const filterHeader = (
    <div className="employer-filter-grid">
      <div className="employer-summary-card">
        <div className="ledger-balance">
          <span>{t(selected ? "Balance" : "To collect")}</span>
          <strong className="balance-display">
            {selected
              ? balanceText(summarize(txs, { employerId: selected, to }).balancePaise, lang)
              : formatINR(lifetimeOwed)}
          </strong>
        </div>
        <Wallet className="ledger-balance-icon" aria-hidden="true" size={24} />
      </div>
      <div className="ledger-filters">
        <label className="field-label">
          {t("Employer")}
          <select
            aria-label={t("Employer")}
            value={selected ?? ""}
            onChange={(event) => setSelected(event.target.value || null)}
          >
            <option value="">{t("All employers")}</option>
            {employers.map((e) => (
              <option key={e.id} value={e.id}>
                {displayName(e)}
              </option>
            ))}
          </select>
        </label>
        <PeriodPicker
          key={selected ?? "all"}
          lang={lang}
          earliest={selected ? defaultRange(txs, selected, today).from : earliestAll}
          value={{
            from: from || (selected ? defaultRange(txs, selected, today).from : earliestAll),
            to,
          }}
          onChange={setPeriod}
        />
      </div>
    </div>
  );
  return (
    <section className="ledger-screen" aria-busy={busy}>
      {!selected && (
        <>
          <div className="page-heading dashboard-heading">
            <span className="screen-icon"><NotebookTabs aria-hidden="true" size={22} /></span>
            <div><h2>{t("Ledger")}</h2><p>{t("All employers")}</p></div>
          </div>
          {filterHeader}
          {employers.length > 0 && (
            <label className="search-field">
              <Search aria-hidden="true" size={18} />
              <input
                aria-label={t("Search employers")}
                placeholder={t("Search employers")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
          {!employers.length && <EmptyState title={t("No records")} />}
          {employers.length > 0 && !visibleCards.length && (
            <EmptyState title={t("No matching employers")} />
          )}
          <ul className="employer-list">
            {visibleCards.map(({ e }) => {
              const balance = summarize(txs, {
                employerId: e.id,
                to,
              }).balancePaise;
              return (
                <li className="ledger-card" key={e.id}>
                  <button
                    className={
                      balance > 0
                        ? "pending"
                        : balance < 0
                          ? "advance"
                          : "settled"
                    }
                    onClick={() => setSelected(e.id)}
                  >
                    <span className="employer-avatar" aria-hidden="true">
                      {e.name.slice(0, 1)}
                    </span>
                    <span className="employer-name">{displayName(e)}</span>
                    <span className="employer-amount">
                      <strong>{formatINR(Math.abs(balance))}</strong>
                      <small>
                        {t(
                          balance > 0
                            ? "Pending"
                            : balance < 0
                              ? "Advance"
                              : "Settled",
                        )}
                      </small>
                    </span>
                    <ChevronRight
                      className="row-chevron"
                      aria-hidden="true"
                      size={18}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {selected && (
        <>
          <button
            className="back-button"
            onClick={() => {
              playback.stop();
              setSelected(null);
              const main = document.querySelector<HTMLElement>("main");
              main?.scrollTo(0, 0);
              main?.focus({ preventScroll: true });
            }}
          >
            <ArrowLeft aria-hidden="true" size={18} />
            {t("Back to employers")}
          </button>
          {selectedCard && <div className="page-heading dashboard-heading">
            <span className="screen-icon"><NotebookTabs aria-hidden="true" size={22} /></span>
            <h2 ref={detailRef} tabIndex={-1}>{displayName(selectedCard.e)}</h2>
          </div>}
          {filterHeader}
          {selectedCard &&
            (() => {
              const { e, st } = selectedCard;
              return (
                <>
                  <div className="timeline-summary">
                    <span>
                      {t("Period earned")}{" "}
                      <b>{formatINR(st.totalEarnedPaise)}</b>
                    </span>
                    <span>
                      {t("Period received")}{" "}
                      <b>{formatINR(st.totalReceivedPaise)}</b>
                    </span>
                  </div>
                  <button type="button" className="secondary-button employer-statement-button"
                    onClick={() => onStatement(e.id, { from: st.from, to: st.to })}>
                    <FileText aria-hidden="true" size={18} /> {t("View statement")}
                  </button>
                  <div className="section-label">
                    <h3>
                      {t("Transactions")}
                      <span className="count-badge">{timeline.length}</span>
                    </h3>
                    <button
                      className="text-link"
                      onClick={() =>
                        playback.speaking
                          ? playback.stop()
                          : void playback.speak(statementToSpeech(st))
                      }
                    >
                      {playback.speaking ? (
                        <Square aria-hidden="true" size={15} />
                      ) : (
                        <Volume2 aria-hidden="true" size={17} />
                      )}
                      {t(
                        playback.speaking ? "Stop speech" : "Hear explanation",
                      )}
                    </button>
                  </div>
                  {!timeline.length && (
                    <p className="empty-state">{t("No entries")}</p>
                  )}
                  <ol className="transaction-timeline">
                    {[...timeline].reverse().map((row) => {
                      const c = columnsOf(row, byId),
                        isReversed = reversed.has(row.id);
                      return (
                        <li
                          className={`history-row ${c.received > 0 ? "payment" : "work"}`}
                          key={row.id}
                        >
                          <span className="timeline-dot" aria-hidden="true">
                            {c.received > 0 ? (
                              <ArrowDownLeft size={19} />
                            ) : (
                              <ArrowUpRight size={19} />
                            )}
                          </span>
                          <div className="timeline-content">
                            <button
                              className="timeline-main transaction-open"
                              aria-label={`${t("Transaction details")}: ${row.effectiveDate}, ${formatINR(row.amountPaise)}`}
                              onClick={() => setOpenedTransaction(row.id)}
                            >
                              <span
                                className={isReversed ? "line-through" : ""}
                              >
                                {row.type === "REVERSAL"
                                  ? t("Reversal")
                                  : row.type === "PAYMENT_RECEIVED"
                                    ? t("Payment received")
                                    : t("Work recorded")}
                                {row.work && (
                                  <em className="transaction-work">
                                    {workLabel(lang, row.work)}
                                  </em>
                                )}
                                <small>
                                  <time dateTime={row.effectiveDate}>
                                    {shortDate(row.effectiveDate, lang)},{" "}
                                    {row.effectiveDate.slice(0, 4)}
                                  </time>{" "}
                                  ·{" "}
                                  {new Intl.DateTimeFormat(lang, {
                                    hour: "numeric",
                                    minute: "2-digit",
                                  }).format(new Date(row.createdAt))}
                                </small>
                              </span>
                              <strong>{formatINR(row.amountPaise)}</strong>
                              <ChevronRight aria-hidden="true" size={17} />
                            </button>
                            <p className="running-balance">
                              {t("Remaining")}:{" "}
                              {balanceText(balances.get(row.id) ?? 0, lang)}
                            </p>
                            {isReversed && (
                              <span className="reversed-label">
                                {t("Reversal")}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  <details className="my-3">
                    <summary>{t("Employer details")}</summary>
                    <form
                      className="grid gap-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        void mutate(() =>
                          session.ledger.updateEmployerDetails(
                            e.id,
                            String(form.get("label") ?? ""),
                            String(form.get("aliases") ?? "").split(","),
                          ),
                        );
                      }}
                    >
                      <label className="field-label">
                        {t("Identifying label")}
                        <input
                          name="label"
                          defaultValue={e.label}
                          maxLength={64}
                        />
                      </label>
                      <label className="field-label">
                        {t("Aliases")}
                        <input
                          name="aliases"
                          defaultValue={e.aliases.join(", ")}
                          maxLength={512}
                        />
                      </label>
                      <button disabled={busy} className="secondary-button">
                        {t("Save details")}
                      </button>
                    </form>
                  </details>
                </>
              );
            })()}
        </>
      )}
      {openedTransaction &&
        (() => {
          const row = txs.find((row) => row.id === openedTransaction);
          if (!row) return null;
          const isReversed = reversed.has(row.id);
          return (
            <TransactionDetail
              row={row}
              employer={
                employers.find((e) => e.id === row.employerId)?.name ?? ""
              }
              remaining={balances.get(row.id) ?? 0}
              reversed={isReversed}
              busy={busy}
              error={error}
              lang={lang}
              today={today}
              dialogRef={transactionDialog}
              close={() => setOpenedTransaction(null)}
              correct={(form) => {
                void correct(row, form);
              }}
              reverse={() => {
                if (window.confirm(t("Reverse confirm")))
                  void mutate(() =>
                    session.ledger.withExclusiveWrite(() =>
                      session.ledger.reverse(row.id, crypto.randomUUID()),
                    ),
                  );
              }}
            />
          );
        })()}
      {error && (
        <p role="alert" className="error-note">
          {error}
        </p>
      )}
      {(playback.failed || playback.consentRequired) && (
        <p role="alert" className="error-note">
          {t(
            playback.consentRequired
              ? "Readback permission"
              : "Speech unavailable",
          )}
        </p>
      )}
    </section>
  );
}

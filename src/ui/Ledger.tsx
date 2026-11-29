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
import PeriodPicker from "./PeriodPicker";

export default function Ledger({
  session,
  lang,
  employers,
  txs,
  refresh,
  kit,
  workerName,
}: Shared) {
  const t = ui(lang),
    today = isoDate(new Date());
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState({ from: "", to: today });
  const from = period.from,
    to = period.to;
  const detailRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) {
      document.querySelector("main")?.scrollTo(0, 0);
      detailRef.current?.focus();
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
      sum + Math.max(0, summarize(txs, { employerId: e.id }).balancePaise),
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
  return (
    <section className="ledger-screen" aria-busy={busy}>
      {!selected && (
        <>
          <div className="page-heading">
            <div>
              <span className="eyebrow">{t("All employers")}</span>
              <h2>{t("Ledger")}</h2>
            </div>
            <div className="compact-total">
              <span>{t("To collect")}</span>
              <strong className="balance-display">
                {formatINR(lifetimeOwed)}
              </strong>
            </div>
          </div>
          {employers.length > 0 && (
            <label className="search-field">
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <circle cx="10" cy="10" r="6" />
                <path d="m15 15 5 5" />
              </svg>
              <input
                aria-label={t("Search employers")}
                placeholder={t("Search employers")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
          {!employers.length && (
            <p className="empty-state">{t("No records")}</p>
          )}
          {employers.length > 0 && !visibleCards.length && (
            <p className="empty-state">{t("No matching employers")}</p>
          )}
          <ul className="employer-list">
            {visibleCards.map(({ e }) => {
              const balance = summarize(txs, { employerId: e.id }).balancePaise;
              return (
                <li className="ledger-card" key={e.id}>
                  <button
                    onClick={() => {
                      setPeriod({
                        from: defaultRange(txs, e.id, today).from,
                        to: today,
                      });
                      setSelected(e.id);
                    }}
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
                    <span className="row-chevron" aria-hidden="true">
                      ›
                    </span>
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
              setSearch("");
              setPeriod({ from: "", to: today });
            }}
          >
            <span aria-hidden="true">←</span>
            {t("Back to employers")}
          </button>
          <div className="page-heading employer-detail-heading">
            <div>
              <span className="eyebrow">{t("Employer")}</span>
              <h2 tabIndex={-1} ref={detailRef}>
                {selectedCard
                  ? displayName(selectedCard.e)
                  : employers.find((e) => e.id === selected)?.name}
              </h2>
            </div>
          </div>
          <div className="detail-total">
            <span>{t("To collect")}</span>
            <strong>
              {balanceText(
                summarize(txs, { employerId: selected }).balancePaise,
                lang,
              )}
            </strong>
          </div>
          <PeriodPicker
            key={selected}
            lang={lang}
            earliest={defaultRange(txs, selected, today).from}
            value={{
              from: from || defaultRange(txs, selected, today).from,
              to,
            }}
            onChange={setPeriod}
          />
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
                  <div className="section-label">
                    <h3>{t("Transactions")}</h3>
                    <button
                      className="text-link"
                      onClick={() =>
                        playback.speaking
                          ? playback.stop()
                          : void playback.speak(statementToSpeech(st))
                      }
                    >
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
                            {c.received > 0 ? "↓" : "+"}
                          </span>
                          <div className="timeline-content">
                            <div className="timeline-main">
                              <span
                                className={isReversed ? "line-through" : ""}
                              >
                                {row.type === "REVERSAL"
                                  ? t("Reversal")
                                  : row.type === "PAYMENT_RECEIVED"
                                    ? t("Payment received")
                                    : t("Work recorded")}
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
                            </div>
                            <p className="running-balance">
                              {t("Remaining")}:{" "}
                              {balanceText(balances.get(row.id) ?? 0, lang)}
                            </p>
                            {isReversed && (
                              <span className="reversed-label">
                                {t("Reversal")}
                              </span>
                            )}
                            {row.type !== "REVERSAL" && !isReversed && (
                              <details>
                                <summary>{t("Correct")}</summary>
                                {(row.type === "WORK_LOGGED" ||
                                  row.type === "PAYMENT_RECEIVED") && (
                                  <form
                                    className="grid gap-3"
                                    onSubmit={(event) => {
                                      event.preventDefault();
                                      void correct(
                                        row,
                                        new FormData(event.currentTarget),
                                      );
                                    }}
                                  >
                                    <label className="field-label">
                                      {t("Amount")} (INR)
                                      <input
                                        name="amount"
                                        inputMode="decimal"
                                        defaultValue={row.amountPaise / 100}
                                        required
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
                                      />
                                    </label>
                                    <button
                                      disabled={busy}
                                      className="secondary-button"
                                    >
                                      {t("Replace entry")}
                                    </button>
                                  </form>
                                )}
                                <button
                                  disabled={busy}
                                  className="danger-button mt-3 w-full"
                                  onClick={() => {
                                    if (window.confirm(t("Reverse confirm")))
                                      void mutate(() =>
                                        session.ledger.withExclusiveWrite(() =>
                                          session.ledger.reverse(
                                            row.id,
                                            crypto.randomUUID(),
                                          ),
                                        ),
                                      );
                                  }}
                                >
                                  {t("Reverse entry")}
                                </button>
                              </details>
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

import { useMemo, useRef, useState } from "react";
import { columnsOf, indexById } from "../domain/ledger";
import { isoDate, validDate } from "../domain/dates";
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
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const valid =
    (!from || validDate(from)) &&
    (!to || validDate(to)) &&
    (!from || !to || from <= to);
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
  const owed = cards.reduce((a, c) => a + Math.max(0, c.st.closingPaise), 0);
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
  return (
    <section className="ledger-screen" aria-busy={busy}>
      <div className="page-heading">
        <h2>{t("Ledger")}</h2>
      </div>
      <p className="text-sm text-ink/80">{t("Remaining wages")}</p>
      <p className="balance-display">{valid ? formatINR(owed) : "\u2014"}</p>
      <p className="mb-5 text-sm text-ink/80">
        {t("As of")}: {to || today}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <label className="field-label">
          {t("From")}
          <input
            type="date"
            value={from}
            max={to || today}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="field-label">
          {t("To")}
          <input
            type="date"
            value={to}
            max={today}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      {!valid && (
        <p role="alert" className="error-note">
          {t("Invalid range")}
        </p>
      )}
      {employers.length === 0 && (
        <p className="empty-state">{t("No records")}</p>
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
      <ul className="space-y-4">
        {cards.map(({ e, st }) => (
          <li
            key={e.id}
            className="ledger-card rounded-2xl border border-ink/15 bg-white p-4"
          >
            <button
              className="w-full text-left"
              aria-expanded={selected === e.id}
              aria-controls={`history-${e.id}`}
              onClick={() => setSelected(selected === e.id ? null : e.id)}
            >
              <span className="block text-lg font-bold">{displayName(e)}</span>
              <span className="my-2 block text-2xl font-bold">
                {balanceText(st.closingPaise, lang)}
              </span>
              <span className="block text-sm text-ink/80">
                {t("Period earned")}: {formatINR(st.totalEarnedPaise)}
                <br />
                {t("Period received")}: {formatINR(st.totalReceivedPaise)}
              </span>
              {from && (
                <span className="block text-sm text-ink/80">
                  {t("Opening balance")}: {balanceText(st.openingPaise, lang)}
                </span>
              )}
            </button>
            {selected === e.id && (
              <div
                id={`history-${e.id}`}
                className="mt-4 border-t border-ink/10 pt-4"
              >
                <button
                  className="secondary-button w-full"
                  onClick={() =>
                    playback.speaking
                      ? playback.stop()
                      : void playback.speak(statementToSpeech(st))
                  }
                >
                  {t(playback.speaking ? "Stop speech" : "Hear explanation")}
                </button>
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
                <ul className="space-y-3">
                  {txs
                    .filter(
                      (row) =>
                        row.employerId === e.id &&
                        row.effectiveDate >= st.from &&
                        row.effectiveDate <= st.to,
                    )
                    .sort(
                      (a, b) =>
                        b.effectiveDate.localeCompare(a.effectiveDate) ||
                        b.createdAt.localeCompare(a.createdAt),
                    )
                    .map((row) => {
                      const c = columnsOf(row, byId),
                        isReversed = reversed.has(row.id);
                      return (
                        <li
                          key={row.id}
                          className="history-row border-t border-ink/10 pt-3 text-sm"
                        >
                          <div className="flex justify-between gap-3">
                            <span className={isReversed ? "line-through" : ""}>
                              {row.effectiveDate}
                              <br />
                              {row.type === "REVERSAL"
                                ? t("Reversal")
                                : row.type === "PAYMENT_RECEIVED"
                                  ? t("Received")
                                  : workLabel(lang, row.work ?? "Work")}
                            </span>
                            <b>
                              {c.earned
                                ? `${c.earned > 0 ? "+" : "\u2212"}${formatINR(Math.abs(c.earned))}`
                                : `${c.received > 0 ? "\u2212" : "+"}${formatINR(Math.abs(c.received))}`}
                            </b>
                          </div>
                          {isReversed && <span>{t("Reversal")}</span>}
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
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

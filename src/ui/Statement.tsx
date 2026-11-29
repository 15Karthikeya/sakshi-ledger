import { useEffect, useMemo, useState } from "react";
import { isoDate, shortDate, validDate } from "../domain/dates";
import { formatINR } from "../domain/money";
import {
  balanceText,
  buildStatement,
  defaultRange,
  statementToSpeech,
  statementToText,
  whatsappUrl,
} from "../domain/statement";
import { displayName } from "../domain/types";
import { ui } from "../i18n/ui";
import { usePlayback } from "./usePlayback";
import type { Shared } from "./shared";

export default function Statement({
  session,
  lang,
  employers,
  txs,
  kit,
  workerName,
  initialEmployer,
}: Shared & { initialEmployer?: string }) {
  const t = ui(lang),
    today = isoDate(new Date());
  const [empId, setEmpId] = useState(initialEmployer ?? employers[0]?.id ?? "");
  const [range, setRange] = useState({ employerId: "", from: "", to: today });
  useEffect(() => {
    if (initialEmployer) setEmpId(initialEmployer);
  }, [initialEmployer]);
  useEffect(() => {
    if (!employers.some((e) => e.id === empId))
      setEmpId(employers[0]?.id ?? "");
  }, [employers, empId]);
  const employer = employers.find((e) => e.id === empId);
  const from =
    range.employerId === empId
      ? range.from
      : defaultRange(txs, empId, today).from;
  const to = range.to;
  const valid = validDate(from) && validDate(to) && from <= to;
  const st = useMemo(
    () =>
      employer && valid
        ? buildStatement({
            txs,
            employer,
            workerName: workerName || "\u2014",
            from,
            to,
            generatedOn: today,
            lang,
          })
        : null,
    [txs, employer, workerName, from, to, today, lang, valid],
  );
  const playback = usePlayback(
    kit,
    lang,
    `${session.mode}:${empId}:${from}:${to}:${txs.length}`,
  );
  const [shareError, setShareError] = useState(false);
  const cell = (n: number | null) => (n === null ? "\u2014" : formatINR(n));
  if (!employers.length)
    return <p className="empty-state">{t("No records")}</p>;
  return (
    <section className="statement-screen">
      <div className="page-heading no-print">
        <h2>{t("Wage statement")}</h2>
      </div>
      <div className="no-print space-y-3">
        <label className="field-label">
          {t("Employer")}
          <select value={empId} onChange={(e) => setEmpId(e.target.value)}>
            {employers.map((e) => (
              <option key={e.id} value={e.id}>
                {displayName(e)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="field-label">
            {t("From")}
            <input
              type="date"
              value={from}
              max={to || today}
              onChange={(e) =>
                setRange({ employerId: empId, from: e.target.value, to })
              }
            />
          </label>
          <label className="field-label">
            {t("To")}
            <input
              type="date"
              value={to}
              max={today}
              onChange={(e) =>
                setRange({ employerId: empId, from, to: e.target.value })
              }
            />
          </label>
        </div>
        {!valid && (
          <p role="alert" className="error-note">
            {t("Invalid range")}
          </p>
        )}
      </div>
      {st && (
        <>
          <article
            id="statement-print"
            className="statement-card mt-5 rounded-2xl border border-ink/15 bg-white p-4"
          >
            <h2 className="text-xl font-bold">{t("Wage statement")}</h2>
            <dl className="statement-meta">
              <div>
                <dt>{t("Worker")}</dt>
                <dd>{st.workerName}</dd>
              </div>
              <div>
                <dt>{t("Employer")}</dt>
                <dd>{displayName(st.employer)}</dd>
              </div>
              <div>
                <dt>{t("Period")}</dt>
                <dd>
                  {st.from} &ndash; {st.to}
                </dd>
              </div>
            </dl>
            <p className="my-3">
              {t("Opening balance")}:{" "}
              <b>{balanceText(st.openingPaise, lang)}</b>
            </p>
            <ol className="statement-mobile">
              {st.rows.map((row, i) => (
                <li key={i}>
                  <div className="flex justify-between gap-3">
                    <time dateTime={row.date}>{shortDate(row.date, lang)}</time>
                    <span>{row.description}</span>
                  </div>
                  <dl className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["Earned", row.earnedPaise],
                        ["Paid", row.receivedPaise],
                        ["Balance", row.balancePaise],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <dt>{t(label)}</dt>
                        <dd>{cell(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ol>
            <div
              className="statement-scroll statement-desktop"
              tabIndex={0}
              role="region"
              aria-label={t("Wage statement")}
            >
              <table className="w-full text-left text-sm">
                <caption className="sr-only">
                  {t("Period")}: {st.from} &ndash; {st.to}
                </caption>
                <thead>
                  <tr>
                    {["Date", "Description", "Earned", "Paid", "Balance"].map(
                      (key, i) => (
                        <th
                          scope="col"
                          key={key}
                          className={i > 1 ? "text-right" : ""}
                        >
                          {t(key as "Date")}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {st.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{shortDate(r.date, lang)}</td>
                      <td>{r.description}</td>
                      <td className="text-right">{cell(r.earnedPaise)}</td>
                      <td className="text-right">{cell(r.receivedPaise)}</td>
                      <td className="text-right">
                        {formatINR(r.balancePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="statement-totals">
              <div>
                <dt>{t("Period earned")}</dt>
                <dd>{formatINR(st.totalEarnedPaise)}</dd>
              </div>
              <div>
                <dt>{t("Period received")}</dt>
                <dd>{formatINR(st.totalReceivedPaise)}</dd>
              </div>
              <div className="font-bold text-lg">
                <dt>{t("Closing balance")}</dt>
                <dd>{balanceText(st.closingPaise, lang)}</dd>
              </div>
            </dl>
            <p className="mt-4 text-sm">
              {t("Generated on")}: {st.generatedOn}
            </p>
            <p className="mt-2 text-sm font-semibold">{st.disclaimer}</p>
          </article>
          <div className="no-print mt-4 grid gap-3">
            <button
              className="secondary-button"
              onClick={() =>
                playback.speaking
                  ? playback.stop()
                  : void playback.speak(statementToSpeech(st))
              }
            >
              {t(playback.speaking ? "Stop speech" : "Hear explanation")}
            </button>
            {(playback.failed || playback.consentRequired) && (
              <p role="alert" className="error-note">
                {t(
                  playback.consentRequired
                    ? "Readback permission"
                    : "Speech unavailable",
                )}
              </p>
            )}
            <button
              className="primary-button"
              onClick={() => {
                const tab = window.open(
                  whatsappUrl(statementToText(st)),
                  "_blank",
                );
                if (tab) {
                  tab.opener = null;
                  setShareError(false);
                } else setShareError(true);
              }}
            >
              {t("Share on WhatsApp")}
            </button>
            {shareError && (
              <p role="alert" className="error-note">
                {t("Share error")}
              </p>
            )}
            <button className="secondary-button" onClick={() => window.print()}>
              {t("Save PDF")}
            </button>
            <p className="text-sm text-ink/80">{t("Print help")}</p>
          </div>
        </>
      )}
    </section>
  );
}

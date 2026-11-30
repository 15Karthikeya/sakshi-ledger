import { Download, Eye, Share2, Volume2, Square, FileText } from "lucide-react";
import { EmptyState } from "./primitives";
import { useEffect, useMemo, useRef, useState } from "react";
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
import PeriodPicker from "./PeriodPicker";

export default function Statement({
  session,
  lang,
  employers,
  txs,
  kit,
  workerName,
  initialEmployer,
  initialPeriod,
  guest = false,
}: Shared & {
  initialEmployer?: string;
  initialPeriod?: { from?: string; to?: string };
  guest?: boolean;
}) {
  const t = ui(lang),
    today = isoDate(new Date());
  const [empId, setEmpId] = useState(initialEmployer ?? "all");
  const [range, setRange] = useState({ employerId: "", from: "", to: today });
  const [includeEntries, setIncludeEntries] = useState(true);
  const [showName, setShowName] = useState(true);
  const [shareError, setShareError] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initialEmployer) setEmpId(initialEmployer);
  }, [initialEmployer]);
  useEffect(() => {
    if (empId !== "all" && !employers.some((e) => e.id === empId))
      setEmpId("all");
  }, [employers, empId]);
  const selected = employers.filter((e) => empId === "all" || e.id === empId);
  const earliest =
    selected.map((e) => defaultRange(txs, e.id, today).from).sort()[0] ?? today;
  const from =
    range.employerId === empId ? range.from : (initialPeriod?.from ?? earliest);
  const to =
    range.employerId === empId ? range.to : (initialPeriod?.to ?? today);
  const valid = validDate(from) && validDate(to) && from <= to && to <= today;
  const statements = useMemo(
    () =>
      valid
        ? selected.map((employer) =>
            buildStatement({
              txs,
              employer,
              workerName: workerName || "—",
              from,
              to,
              generatedOn: today,
              lang,
            }),
          )
        : [],
    [txs, employers, empId, workerName, from, to, today, lang, valid],
  );
  const playback = usePlayback(
    kit,
    lang,
    `${session.mode}:${empId}:${from}:${to}:${txs.length}`,
  );
  const cell = (n: number | null) => (n === null ? "—" : formatINR(n));
  const exportText = statements
    .map((st) => {
      const doc = { ...st, workerName: showName ? st.workerName : "—" };
      return statementToText(includeEntries ? doc : { ...doc, rows: [] });
    })
    .join("\n\n");
  return (
    <section className="statement-screen">
      <div className="page-heading dashboard-heading no-print">
        <span className="screen-icon"><FileText aria-hidden="true" size={22} /></span>
        <div>
          <h2>{t("Wage statement")}</h2>
          <p>{t(guest ? "Choose employer and period to preview." : "Choose employer and period, then save or share.")}</p>
        </div>
      </div>
      {!employers.length ? (
        <EmptyState title={t("No records")} />
      ) : (
        <>
          <div className="statement-options no-print">
            <label className="field-label">
              {t("Employer")}
              <select
                aria-label={t("Employer")}
                value={empId}
                onChange={(e) => setEmpId(e.target.value)}
              >
                <option value="all">{t("All employers")}</option>
                {employers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {displayName(e)}
                  </option>
                ))}
              </select>
            </label>
            <PeriodPicker
              key={empId}
              lang={lang}
              earliest={earliest}
              value={{ from, to }}
              onChange={(next) => setRange({ employerId: empId, ...next })}
            />
            <details className="export-more">
              <summary>{t("More options")}</summary>
              <label className="consent-setting">
                <input
                  type="checkbox"
                  checked={includeEntries}
                  onChange={(e) => setIncludeEntries(e.target.checked)}
                />
                {t("Include each transaction")}
              </label>
              <label className="consent-setting">
                <input
                  type="checkbox"
                  checked={showName}
                  onChange={(e) => setShowName(e.target.checked)}
                />
                {t("Show my name")}
              </label>
            </details>
            <button type="button" className="primary-button preview-action"
              disabled={!statements.length}
              onClick={() => {
                preview.current?.scrollIntoView({ block: "start" });
                preview.current?.focus({ preventScroll: true });
              }}>
              <Eye aria-hidden="true" size={18} /> {t("Preview statement")}
            </button>
          </div>
          {statements.length > 0 && (
            <div className="preview-heading no-print">
              <span>{t("Statement preview")}</span>
              <button
                className="text-link"
                onClick={() =>
                  playback.speaking
                    ? playback.stop()
                    : void playback.speak(
                        statements.map(statementToSpeech).join(" "),
                      )
                }
              >
                {playback.speaking ? (
                  <Square size={15} aria-hidden="true" />
                ) : (
                  <Volume2 size={17} aria-hidden="true" />
                )}
                {t(playback.speaking ? "Stop speech" : "Hear explanation")}
              </button>
            </div>
          )}
          {(playback.failed || playback.consentRequired) && (
            <p role="alert" className="error-note no-print">
              {t(
                playback.consentRequired
                  ? "Readback permission"
                  : "Speech unavailable",
              )}
            </p>
          )}
          <div
            id="statement-print"
            ref={preview}
            tabIndex={0}
            role="region"
            aria-label={t("Statement preview")}
          >
            {statements.map((st) => (
              <div key={st.employer.id} className="statement-page">
                <article className="statement-card">
                  <div className="document-header">
                    <span className="document-brand">
                      <FileText aria-hidden="true" size={22} />
                      Sakshi
                    </span>
                    <h3>{t("Wage statement")}</h3>
                  </div>
                  {guest && <p className="guest-statement-note">{t("Guest sample statement")}</p>}
                  <dl className="statement-totals">
                    <div>
                      <dt>{t("Period earned")}</dt>
                      <dd>{formatINR(st.totalEarnedPaise)}</dd>
                    </div>
                    <div>
                      <dt>{t("Period received")}</dt>
                      <dd>{formatINR(st.totalReceivedPaise)}</dd>
                    </div>
                    <div>
                      <dt>{t("Closing balance")}</dt>
                      <dd>{balanceText(st.closingPaise, lang)}</dd>
                    </div>
                  </dl>
                  <dl className="statement-meta">
                    {showName && (
                      <div>
                        <dt>{t("Worker")}</dt>
                        <dd>{st.workerName}</dd>
                      </div>
                    )}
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
                  <p className="opening-balance">
                    {t("Opening balance")}:{" "}
                    <b>{balanceText(st.openingPaise, lang)}</b>
                  </p>
                  {includeEntries && !st.rows.length && <p className="statement-empty">{t("No entries")}</p>}
                  {includeEntries && st.rows.length > 0 && (
                    <>
                      <ol className="statement-mobile">
                        {st.rows.map((row, i) => (
                          <li key={i}>
                            <div className="flex justify-between gap-3">
                              <time dateTime={row.date}>
                                {shortDate(row.date, lang)}
                              </time>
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
                              {[
                                "Date",
                                "Description",
                                "Earned",
                                "Paid",
                                "Balance",
                              ].map((key, i) => (
                                <th
                                  scope="col"
                                  key={key}
                                  className={i > 1 ? "text-right" : ""}
                                >
                                  {t(key as "Date")}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {st.rows.map((r, i) => (
                              <tr key={i}>
                                <td>{shortDate(r.date, lang)}</td>
                                <td>{r.description}</td>
                                <td className="text-right">
                                  {cell(r.earnedPaise)}
                                </td>
                                <td className="text-right">
                                  {cell(r.receivedPaise)}
                                </td>
                                <td className="text-right">
                                  {formatINR(r.balancePaise)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                  <p className="mt-4 text-sm">
                    {t("Generated on")}: {st.generatedOn}
                  </p>
                  <p className="mt-2 text-sm font-semibold">{st.disclaimer}</p>
                </article>
              </div>
            ))}
          </div>
          <div className={`statement-download-bar no-print${guest ? " guest-export" : ""}`}>
            <p className="export-hint">{t(guest ? "Sign in to export" : "Print help")}</p>
            {shareError && <p role="alert" className="error-note">{t("Share error")}</p>}
            <div className="export-actions">
              <button
                className="primary-button"
                disabled={!valid || guest}
                onClick={() => window.print()}
              >
                <Download aria-hidden="true" size={18} />
                {t("Save PDF")}
              </button>
              <button
                className="secondary-button"
                disabled={!valid || guest}
                onClick={() => {
                  const tab = window.open(whatsappUrl(exportText), "_blank");
                  if (tab) {
                    tab.opener = null;
                    setShareError(false);
                  } else setShareError(true);
                }}
              >
                <Share2 aria-hidden="true" size={18} />
                {t("Share on WhatsApp")}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

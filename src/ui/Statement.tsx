import { useEffect, useMemo, useState } from "react";
import { isoDate, shortDate } from "../domain/dates";
import { formatINR } from "../domain/money";
import { buildStatement, defaultRange, statementToText, whatsappUrl } from "../domain/statement";
import { displayName } from "../domain/types";
import { messages } from "../i18n/messages";
import type { Shared } from "./shared";

export default function Statement({ session, lang, employers, txs, kit, workerName, initialEmployer }: Shared & { initialEmployer?: string }) {
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState(false);
  useEffect(() => () => kit.tts.forEach((provider) => provider.stop()), [kit]);
  const [empId, setEmpId] = useState(initialEmployer ?? employers[0]?.id ?? "");
  const today = isoDate(new Date());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today);
  useEffect(() => { if (initialEmployer) setEmpId(initialEmployer); }, [initialEmployer]);
  useEffect(() => { if (!empId && employers[0]) setEmpId(employers[0].id); }, [employers, empId]);
  useEffect(() => { if (empId) setFrom(defaultRange(txs, empId, today).from); }, [empId]); // eslint-disable-line react-hooks/exhaustive-deps

  const employer = employers.find((e) => e.id === empId);
  const st = useMemo(() => (employer && from && to && from <= to ? buildStatement({ txs, employer, workerName: workerName || "—", from, to, generatedOn: today }) : null), [txs, employer, from, to, workerName, today]);

  async function hear() {
    if (!employer) return;
    const text = messages(lang).explain(employer.name, await session.ledger.summary({ employerId: employer.id, to }));
    setVoiceError(false);
    setSpeaking(true);
    try { await kit.tts[0]?.speak(text, lang); }
    catch { setVoiceError(true); }
    finally { setSpeaking(false); }
  }
  const cell = (n: number | null) => (n === null ? "—" : formatINR(n));

  if (!employers.length) return <p className="pt-6 text-ink/60">No records yet. Add an entry on the Speak tab first.</p>;
  return (
    <section className="pt-4">
      <div className="no-print space-y-2">
        <select aria-label="Employer" value={empId} onChange={(e) => setEmpId(e.target.value)} className="min-h-[56px] w-full rounded-lg border border-ink/30 bg-white px-3 text-base">
          {employers.map((e) => <option key={e.id} value={e.id}>{displayName(e)}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-[56px] w-full rounded border border-ink/30 bg-white px-2" /></label>
          <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-[56px] w-full rounded border border-ink/30 bg-white px-2" /></label>
        </div>
        {from && to && from > to && <p role="alert">Choose an end date on or after the start date.</p>}
      </div>

      {st && (
        <article id="statement-print" className="mt-4 rounded-xl border border-ink/15 bg-white p-4 text-sm">
          <h2 className="text-lg font-bold">Wage statement</h2>
          <p>Worker: {st.workerName}</p>
          <p>Employer: {displayName(st.employer)}</p>
          <p>Period: {st.from} – {st.to}</p>
          <p className="mt-2">Opening balance: <b>{formatINR(st.openingPaise)}</b></p>
          <div className="overflow-x-auto">
            <table className="mt-2 w-full text-left">
              <thead><tr className="border-b border-ink/20"><th>Date</th><th>Description</th><th className="text-right">Earned</th><th className="pl-1 text-right">Paid</th><th className="pl-1 text-right">Balance</th></tr></thead>
              <tbody>
                {st.rows.map((r, i) => (
                  <tr key={i} className="border-b border-ink/10"><td>{shortDate(r.date)}</td><td>{r.description}</td><td className="text-right">{cell(r.earnedPaise)}</td><td className="text-right">{cell(r.receivedPaise)}</td><td className="text-right">{formatINR(r.balancePaise)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2">Total earned: {formatINR(st.totalEarnedPaise)} · Total received: {formatINR(st.totalReceivedPaise)}</p>
          <p className="text-base font-bold">Closing balance: {formatINR(st.closingPaise)} {st.closingPaise < 0 ? "(advance)" : st.closingPaise === 0 ? "(settled)" : "(pending)"}</p>
          <p className="mt-2 text-ink/70">Generated on {st.generatedOn}. {st.closingPaise > 0 ? `${formatINR(st.closingPaise)} remains payable.` : st.closingPaise < 0 ? `${formatINR(-st.closingPaise)} was paid in advance.` : "Wages are settled."}</p>
          <p className="mt-2 font-semibold">{st.disclaimer}</p>
        </article>
      )}

      {st && (
        <div className="no-print mt-4 space-y-2">
          <button className="w-full rounded-lg bg-green-100 font-semibold text-green-800" onClick={() => speaking ? kit.tts.forEach((provider) => provider.stop()) : void hear()}>{speaking ? "Stop speech" : "Hear explanation"}</button>
          {voiceError && <p role="alert">Speech is unavailable. The explanation appears in the statement.</p>}
          <button className="w-full rounded-lg bg-green-700 font-bold text-white" onClick={() => window.open(whatsappUrl(statementToText(st)), "_blank", "noopener")}>Share on WhatsApp</button>
          <button className="w-full rounded-lg border-2 border-green-700 font-semibold text-green-700" onClick={() => window.print()}>Download PDF (print → Save as PDF)</button>
          <p className="text-xs text-ink/60">PDF uses your browser’s print-to-PDF so Telugu/Hindi text renders correctly. WhatsApp opens a draft for you to send yourself; nothing is sent automatically.</p>
        </div>
      )}
    </section>
  );
}

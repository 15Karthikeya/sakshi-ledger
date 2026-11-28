import { useEffect, useMemo, useState } from "react";
import { columnsOf, indexById, summarize } from "../domain/ledger";
import { formatINR, toPaise } from "../domain/money";
import { displayName } from "../domain/types";
import { messages } from "../i18n/messages";
import type { Shared } from "./shared";

export default function Ledger({ session, lang, employers, txs, refresh, kit }: Shared) {
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => kit.tts.forEach((provider) => provider.stop()), [kit]);
  const [selected, setSelected] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const m = messages(lang);

  const cards = useMemo(() => employers.map((e) => ({ e, s: summarize(txs, { employerId: e.id, from: from || undefined, to: to || undefined }) })), [employers, txs, from, to]);
  const owed = cards.filter((c) => c.s.kind === "OUTSTANDING").reduce((a, c) => a + c.s.balancePaise, 0);
  const byId = useMemo(() => indexById(txs), [txs]);
  const history = useMemo(() => txs.filter((t) => t.employerId === selected && (!from || t.effectiveDate >= from) && (!to || t.effectiveDate <= to))
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.createdAt.localeCompare(a.createdAt)), [txs, selected, from, to]);
  const reversed = useMemo(() => new Set(txs.filter((t) => t.type === "REVERSAL").map((t) => t.correctsId)), [txs]);

  async function hear(id: string) {
    const e = employers.find((x) => x.id === id)!;
    const text = m.explain(e.name, await session.ledger.summary({ employerId: id, from: from || undefined, to: to || undefined }));
    setSpeaking(true);
    try { await kit.tts[0]?.speak(text, lang); }
    catch { setError("Speech is unavailable. The balance appears above."); }
    finally { setSpeaking(false); }
  }
  async function correct(transaction: typeof txs[number], form: FormData) {
    const amount = String(form.get("amount") ?? "").trim();
    const date = String(form.get("date") ?? "");
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 || !date) {
      setError("Enter a positive amount and a date.");
      return;
    }
    if (!window.confirm(`Replace this entry with ${formatINR(toPaise(Number(amount)))} dated ${date}?`)) return;
    const replacement = transaction.type === "PAYMENT_RECEIVED" ? { paidPaise: toPaise(Number(amount)) } : { earnedPaise: toPaise(Number(amount)) };
    await session.ledger.withExclusiveWrite(() => session.ledger.commit({
      ...replacement, commandId: crypto.randomUUID(), employerId: transaction.employerId,
      date, work: transaction.work, reverseIds: [transaction.id],
    }));
    setError("");
    await refresh();
  }

  async function reverse(id: string) {
    if (!window.confirm("Reverse this entry? The original stays in your history and a reversal is added.")) return;
    await session.ledger.withExclusiveWrite(() => session.ledger.reverse(id, crypto.randomUUID()));
    await refresh();
  }
  const label = (k: string, d: number) => (k === "ADVANCE" ? `Advance ${formatINR(-d)}` : k === "SETTLED" ? "Settled" : `${formatINR(d)} pending`);

  return (
    <section className="pt-4">
      <p className="text-sm text-ink/70">Total remaining wages</p>
      <p className="mb-4 text-5xl font-bold">{formatINR(owed)}</p>
      <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-[56px] w-full rounded border border-ink/30 bg-white px-2" /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-[56px] w-full rounded border border-ink/30 bg-white px-2" /></label>
      </div>
      {cards.length === 0 && <p className="text-ink/60">No employers yet. Speak your first entry on the Speak tab.</p>}
      {error && <p role="alert">{error}</p>}
      <ul className="space-y-3">
        {cards.map(({ e, s }) => (
          <li key={e.id} className="rounded-xl border border-ink/15 bg-white p-4">
            <button className="w-full text-left" onClick={() => setSelected(selected === e.id ? null : e.id)}>
              <span className="block text-lg font-bold">{displayName(e)}</span>
              <span className={`block text-2xl font-bold ${s.kind === "OUTSTANDING" ? "text-ink" : s.kind === "ADVANCE" ? "text-amber-700" : "text-green-700"}`}>{label(s.kind, s.balancePaise)}</span>
              <span className="block text-sm text-ink/60">Earned {formatINR(s.earnedPaise)} · Received {formatINR(s.receivedPaise)}</span>
            </button>
            {selected === e.id && (
              <div className="mt-3 border-t border-ink/10 pt-3">
                <button className="mb-2 rounded-lg bg-green-100 px-3 font-semibold text-green-800" onClick={() => speaking ? kit.tts.forEach((provider) => provider.stop()) : void hear(e.id)}>{speaking ? "Stop speech" : "Hear explanation"}</button>
                <details className="mb-3">
                  <summary className="py-3">Employer label and aliases</summary>
                  <form className="grid gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    void session.ledger.updateEmployerDetails(e.id, String(form.get("label") ?? ""), String(form.get("aliases") ?? "").split(","))
                      .then(refresh).catch(() => setError("Could not save employer details."));
                  }}>
                    <label>Identifying label<input className="block min-h-[56px] w-full rounded border px-2" name="label" defaultValue={e.label} maxLength={64} /></label>
                    <label>Aliases (comma separated)<input className="block min-h-[56px] w-full rounded border px-2" name="aliases" defaultValue={e.aliases.join(", ")} maxLength={512} /></label>
                    <button className="rounded-lg border font-semibold">Save employer details</button>
                  </form>
                </details>
                <ul className="space-y-2 text-sm">
                  {history.map((t) => {
                    const c = columnsOf(t, byId);
                    const isRev = reversed.has(t.id);
                    return (
                      <li key={t.id} className={`flex items-center justify-between gap-2 ${isRev ? "text-ink/40 line-through" : ""}`}>
                        <span>{t.effectiveDate} · {t.type === "REVERSAL" ? "Reversal" : t.type === "PAYMENT_RECEIVED" ? "Received" : t.work ?? "Work"}</span>
                        <span className="font-semibold">{c.earned ? `+${formatINR(c.earned)}` : `−${formatINR(c.received)}`}</span>
                        {t.type !== "REVERSAL" && !isRev && <details>
                          <summary className="py-3 text-green-700">Correct</summary>
                          {(t.type === "WORK_LOGGED" || t.type === "PAYMENT_RECEIVED") && <form className="grid gap-2" onSubmit={(event) => {
                            event.preventDefault();
                            void correct(t, new FormData(event.currentTarget)).catch(() => setError("Could not correct the entry."));
                          }}>
                            <label>Amount (₹)<input className="block min-h-[56px] w-full rounded border px-2" name="amount" inputMode="decimal" defaultValue={t.amountPaise / 100} required /></label>
                            <label>Date<input className="block min-h-[56px] w-full rounded border px-2" name="date" type="date" defaultValue={t.effectiveDate} required /></label>
                            <button className="text-green-700 underline">Replace entry</button>
                          </form>}
                          <button className="text-red-700 underline" onClick={() => void reverse(t.id).catch(() => setError("Could not reverse the entry."))}>Reverse entry</button>
                        </details>}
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

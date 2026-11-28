import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Employer, Lang, Transaction } from "../domain/types";
import { createSession, type Mode } from "./session";
import { createVoiceKit } from "./voice";
import { VoiceMetricsCollector } from "../voice/metrics";
import Speak from "./Speak";
import Ledger from "./Ledger";
import Statement from "./Statement";

export type Tab = "speak" | "ledger" | "statement";
const LANGS: { id: Lang; label: string }[] = [{ id: "te-IN", label: "తెలుగు" }, { id: "hi-IN", label: "हिन्दी" }, { id: "en-IN", label: "English" }];

export default function App() {
  const [tab, setTab] = useState<Tab>("speak");
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem("sakshi.lang") as Lang) || "te-IN");
  const [mode, setMode] = useState<Mode>("real");
  const [workerName, setWorkerName] = useState(() => localStorage.getItem("sakshi.name") || "");
  const [sarvam, setSarvam] = useState(false);
  const [records, setRecords] = useState<{ session: ReturnType<typeof createSession>; employers: Employer[]; txs: Transaction[] }>();
  const [storageError, setStorageError] = useState(false);
  const [statementFor, setStatementFor] = useState<string | undefined>();
  const langRef = useRef(lang);
  langRef.current = lang;

  const session = useMemo(() => createSession(mode, () => langRef.current), [mode]);
  const kit = useMemo(() => createVoiceKit(sarvam), [sarvam]);
  const metrics = useMemo(() => new VoiceMetricsCollector(), []);

  const refresh = useCallback(async () => {
    try {
      const [employers, txs] = await Promise.all([session.ledger.employers(), session.ledger.transactions()]);
      setRecords({ session, employers, txs });
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [session]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { localStorage.setItem("sakshi.lang", lang); }, [lang]);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then((j) => setSarvam(!!j.sarvam)).catch(() => setSarvam(false));
  }, []);

  const active = records?.session === session ? records : undefined;
  const shared = { session, lang, employers: active?.employers ?? [], txs: active?.txs ?? [], refresh, kit, metrics, workerName };
  const tabs: [Tab, string][] = lang === "te-IN"
    ? [["speak", "మాట్లాడండి"], ["ledger", "లెక్కలు"], ["statement", "వివరాలు"]]
    : lang === "hi-IN"
      ? [["speak", "बोलें"], ["ledger", "हिसाब"], ["statement", "विवरण"]]
      : [["speak", "Speak"], ["ledger", "Ledger"], ["statement", "Statement"]];

  return (
    <div className="mx-auto flex h-full max-w-md flex-col bg-paper">
      <header className="no-print flex items-center justify-between px-5 pt-4">
        <h1 className="text-xl font-bold text-green-700">Sakshi</h1>
        <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="min-h-[56px] rounded-lg border border-green-700/30 bg-white px-3 text-base">
          {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </header>
      {mode === "practice" && (
        <div className="no-print mx-5 mt-2 rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white">
          PRACTICE MODE — demonstration records only. Nothing here is saved to your real notebook.
        </div>
      )}
      <main className="flex-1 overflow-y-auto px-5 pb-6">
        {storageError && <p role="alert">Local storage is unavailable. Check browser storage settings or switch to practice mode.</p>}
        {tab === "speak" && <Speak {...shared} mode={mode} setMode={setMode} setTab={setTab} setStatementFor={setStatementFor} sarvam={sarvam} setWorkerName={(n) => { setWorkerName(n); localStorage.setItem("sakshi.name", n); }} />}
        {tab === "ledger" && <Ledger {...shared} />}
        {tab === "statement" && <Statement {...shared} initialEmployer={statementFor} />}
      </main>
      <nav className="no-print grid grid-cols-3 border-t border-green-700/20 bg-white pb-[env(safe-area-inset-bottom)]">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id} className={`text-base font-semibold ${tab === id ? "text-green-700 border-t-4 border-green-700" : "text-ink/60 border-t-4 border-transparent"}`}>{label}</button>
        ))}
      </nav>
    </div>
  );
}

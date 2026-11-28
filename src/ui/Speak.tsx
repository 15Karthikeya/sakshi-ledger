import { useEffect, useMemo, useRef, useState } from "react";
import type { DraftView, Reply } from "../conversation/controller";
import { summarize } from "../domain/ledger";
import { formatINR } from "../domain/money";
import { IndexedDbRepository } from "../storage/repository";
import type { Tab } from "./App";
import { PRACTICE, type Mode } from "./session";
import type { Shared } from "./shared";

interface Props extends Shared { mode: Mode; setMode: (m: Mode) => void; setTab: (t: Tab) => void; setStatementFor: (id?: string) => void; sarvam: boolean; setWorkerName: (n: string) => void }

export default function Speak(p: Props) {
  const { session, lang, employers, txs, kit, metrics } = p;
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [showMetrics, setShowMetrics] = useState(false);
  const speechToken = useRef(0);
  const processing = useRef(false);
  const token = useRef(0); // ignores stale async responses
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => {
    token.current++;
    speechToken.current++;
    abort.current?.abort();
    kit.tts.forEach((tts) => tts.stop());
  }, [session, kit, lang]);
  useEffect(() => { setListening(false); setSpeaking(false); }, [session, kit, lang]);

  // Reset the displayed draft when switching notebooks.
  useEffect(() => { setReply(null); setHeard(""); }, [session]);

  const owed = useMemo(() => {
    const per = employers.map((e) => summarize(txs, { employerId: e.id }));
    const out = per.filter((s) => s.kind === "OUTSTANDING");
    return { total: out.reduce((a, s) => a + s.balancePaise, 0), count: out.length };
  }, [employers, txs]);
  const recent = useMemo(() => [...txs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5), [txs]);
  const nameOf = (id: string) => employers.find((e) => e.id === id)?.name ?? "?";

  const stopSpeech = () => { speechToken.current++; kit.tts.forEach((t) => t.stop()); setSpeaking(false); };

  async function speak(text: string) {
    if (!text || !kit.tts.length) return;
    const current = ++speechToken.current;
    for (const tts of kit.tts) {
      if (current !== speechToken.current) return;
      try {
        setSpeaking(true);
        const t0 = performance.now();
        await tts.speak(text, lang, () => metrics.record("ttsFirstAudio", performance.now() - t0));
        if (current === speechToken.current) setSpeaking(false);
        return;
      } catch { /* try next provider */ }
    }
    if (current === speechToken.current) setSpeaking(false);
  }

  async function process(text: string) {
    if (processing.current) return;
    processing.current = true;
    abort.current?.abort();
    setListening(false);
    stopSpeech();
    const my = ++token.current;
    try {
      setHeard(text); setError("");
      metrics.mark("process");
      const t0 = performance.now();
      const r = await session.controller.handle(text);
      if (r.ignored || my !== token.current) return; // stale or concurrent
      metrics.record("intent", performance.now() - t0);
      setReply(r);
      await p.refresh();
      if (my !== token.current) return;
      const navigate = r.navigate;
      const sp = speak(r.say);
      metrics.record("endToEnd", metrics.since("process"));
      await sp;
      if (my !== token.current) return;
      if (navigate) { p.setStatementFor(navigate.employerId); p.setTab("statement"); } // spoken feedback is finished before any automatic mic reopening
      if (r.saved || r.navigate || (r.balances && !r.expectsAnswer)) metrics.record("taskTime", metrics.since("task"));
    } finally {
      processing.current = false;
    }
  }

  async function listen() {
    if (processing.current) return;
    if (abort.current && !abort.current.signal.aborted) { kit.stt.forEach((s) => s.stop()); return; } // manual stop button
    if (localStorage.getItem("sakshi.micConsent") !== (p.sarvam ? "cloud" : "browser")) { setConsent(true); return; }
    stopSpeech(); // TTS must never feed the microphone
    const request = new AbortController();
    abort.current = request;
    session.controller.beginListening();
    setListening(true); setError("");
    if (!session.controller.hasDraft()) metrics.mark("task");
    let lastErr: unknown;
    for (const stt of kit.stt) {
      try {
        const res = await stt.listen({ lang, keyterms: employers.flatMap((e) => [e.name, ...e.aliases]), mode: session.controller.hasDraft() ? "short" : "long", signal: request.signal });
        if (request.signal.aborted) return;
        abort.current = null;
        setListening(false);
        metrics.record("endpointDelay", res.endpointDelayMs); metrics.record("stt", res.sttMs);
        if (res.text.trim()) await process(res.text.trim());
        else session.controller.endListening();
        return;
      } catch (e) { if (request.signal.aborted) return; lastErr = e; }
    }
    abort.current = null;
    setListening(false);
    session.controller.endListening();
    setError(kit.stt.length ? "Could not hear you. Please try again or type below." : "Microphone not available. Type below or use the practice examples.");
    if (lastErr) console.warn(lastErr);
  }

  async function deleteAll() {
    if (!window.confirm("Delete ALL records stored on this phone? This cannot be undone.")) return;
    abort.current?.abort();
    stopSpeech();
    await new IndexedDbRepository().clearAll();
    session.controller.cancel();
    localStorage.removeItem("sakshi.micConsent");
    p.setWorkerName("");
    setTyped("");
    setHeard("");
    setReply(null);
    setListening(false);
    await p.refresh();
  }

  const d: DraftView | undefined = reply?.draft;
  const labels = lang === "te-IN"
    ? { owed: "మీకు రావాల్సిన జీతం", tap: "నొక్కి మాట్లాడండి", listening: "వింటోంది… ఆపడానికి నొక్కండి", speaking: "చెబుతోంది… ఆపడానికి నొక్కండి", hint: "శర్మ గారి ఇంట్లో 500 రూపాయల పని చేశాను", type: "ఇక్కడ టైప్ చేయండి…", send: "పంపండి", confirm: "సరిచూడండి", save: "అవును, సేవ్ చేయండి", cancel: "రద్దు", saved: "సేవ్ అయింది" }
    : lang === "hi-IN"
      ? { owed: "आपकी बाकी मज़दूरी", tap: "दबाकर बोलें", listening: "सुन रही हूँ… रोकने के लिए दबाएँ", speaking: "बोल रही हूँ… रोकने के लिए दबाएँ", hint: "शर्मा जी के घर 500 रुपये का काम किया", type: "यहाँ लिखें…", send: "भेजें", confirm: "पुष्टि करें", save: "हाँ, दर्ज करें", cancel: "रद्द करें", saved: "दर्ज हो गया" }
      : { owed: "Your remaining wages", tap: "Tap and speak", listening: "Listening… tap to stop", speaking: "Speaking… tap to stop", hint: "I did ₹500 of work at Sharma's house", type: "Or type here…", send: "Send", confirm: "Please confirm", save: "Yes, save", cancel: "Cancel", saved: "Saved" };
  const status = listening ? labels.listening : speaking ? labels.speaking : labels.tap;

  return (
    <section className="pt-4">
      <p className="text-center text-sm text-ink/70">{labels.owed}</p>
      <p className="text-center text-6xl font-bold tracking-tight text-ink">{formatINR(owed.total)}</p>
      <p className="mb-5 text-center text-sm text-ink/70">Across {owed.count} employer{owed.count === 1 ? "" : "s"}</p>

      <div className="flex flex-col items-center">
        <button aria-label={status} onClick={() => (speaking ? stopSpeech() : void listen())}
          className={`flex h-32 w-32 items-center justify-center rounded-full bg-green-700 text-5xl text-white active:scale-95 ${listening ? "pulse-ring" : ""}`}>
          {speaking ? "■" : "🎙"}
        </button>
        <p className="mt-3 text-lg font-semibold">{status}</p>
        <p className="text-sm text-ink/60">“{labels.hint}”</p>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-amber-700/10 p-3 text-amber-700">{error}</p>}
      {heard && <p className="mt-4 text-sm text-ink/60">Heard: <span className="text-ink">“{heard}”</span></p>}

      {d && (
        <div className="mt-3 rounded-xl border-2 border-green-700 bg-white p-4" aria-live="polite">
          <p className="text-sm font-semibold text-green-700">{reply?.phase === "CONFIRMING" ? labels.confirm : "Draft"}</p>
          <p className="text-xl font-bold">{d.employerName ?? "Employer?"}</p>
          {d.earnedPaise !== undefined && <p>Earned: <b>{formatINR(d.earnedPaise)}</b> {d.work ?? ""}</p>}
          {d.paidPaise !== undefined && <p>Received: <b>{formatINR(d.paidPaise)}</b></p>}
          <p>{d.deltaPaise >= 0 ? "Pending change" : "Advance"}: <b>{formatINR(Math.abs(d.deltaPaise))}</b> · {d.date}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {reply?.phase === "CONFIRMING" && <button onClick={() => void process("yes")} className="rounded-lg bg-green-700 font-bold text-white">{labels.save}</button>}
            <button onClick={() => void process("cancel")} className="rounded-lg border-2 border-ink/30 font-semibold">{labels.cancel}</button>
          </div>
        </div>
      )}
      {reply && <p className="mt-3 text-lg" aria-live="polite">{reply.say}</p>}
      {reply?.saved && !reply.alreadySaved && <p className="mt-2 rounded-lg bg-green-100 p-3 font-semibold text-green-800">✓ {labels.saved}</p>}
      {reply?.balances && <ul className="mt-2 text-sm">{reply.balances.map((b) => <li key={b.employerId}>{b.name}: {b.kind === "ADVANCE" ? `Advance ${formatINR(-b.balancePaise)}` : b.kind === "SETTLED" ? "Settled" : `${formatINR(b.balancePaise)} pending`}</li>)}</ul>}

      <form className="mt-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { void process(typed.trim()); setTyped(""); } }}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={labels.type} placeholder={labels.type} className="min-h-[56px] flex-1 rounded-lg border border-ink/30 bg-white px-3 text-base" />
        <button className="rounded-lg bg-green-700 px-4 font-semibold text-white">{labels.send}</button>
      </form>

      <div className="mt-5">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{p.mode === "practice" ? "Practice examples" : "Recent activity"}</h2>
          <button className="text-sm font-semibold text-green-700 underline" onClick={() => { p.setMode(p.mode === "real" ? "practice" : "real"); }}>
            {p.mode === "real" ? "Try practice mode" : "Exit practice"}
          </button>
        </div>
        {p.mode === "practice" ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            {PRACTICE.map((x) => <button key={x.id} className="rounded-lg border border-green-700/40 bg-white px-2 text-sm" onClick={() => void process(x.text)}>{x.label}</button>)}
            <p className="col-span-2 text-xs text-ink/60">Run in order: work → payment → balance → statement. Then say “yes” to confirm each.</p>
          </div>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {recent.length === 0 && <li className="text-ink/60">No entries yet.</li>}
            {recent.map((t) => <li key={t.id}>{t.effectiveDate} · {nameOf(t.employerId)} · {t.type === "PAYMENT_RECEIVED" ? "Received" : t.type === "WORK_LOGGED" ? "Work" : t.type === "REVERSAL" ? "Reversed" : "Correction"} {formatINR(t.amountPaise)}</li>)}
          </ul>
        )}
      </div>

      <div className="mt-6 space-y-2 border-t border-ink/10 pt-3 text-sm text-ink/70">
        <p>Voice: {p.sarvam ? "Sarvam cloud voice (audio is sent to the server to be understood, never stored)." : "Browser voice / typing (zero-key mode). Browser speech recognition may use the browser vendor’s cloud."}</p>
        <label className="flex items-center gap-2">Your name on statements
          <input defaultValue={p.workerName} onBlur={(e) => p.setWorkerName(e.target.value)} className="min-h-[56px] flex-1 rounded border border-ink/30 bg-white px-2" /></label>
        <div className="flex gap-4">
          <button className="underline" onClick={() => setShowMetrics(!showMetrics)}>Voice timings</button>
          <button className="text-red-700 underline" onClick={() => void deleteAll()}>Delete all my data</button>
        </div>
        {showMetrics && <pre className="overflow-x-auto rounded bg-white p-2 text-xs">{JSON.stringify(metrics.summary(), null, 1) || "{}"}{"\n(ms, measured on this device)"}</pre>}
      </div>

      {consent && (
        <div role="dialog" aria-modal className="fixed inset-0 z-10 flex items-end bg-black/40">
          <div className="mx-auto w-full max-w-md rounded-t-2xl bg-paper p-5">
            <h2 className="text-lg font-bold">Use your microphone?</h2>
            <p className="mt-2">Sakshi listens only while you tap the button. {p.sarvam ? "Your voice is sent to a cloud service to be understood, and is not stored." : "Your phone’s speech service may process your voice in the cloud."} Money calculations happen on your phone.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button className="rounded-lg border-2 border-ink/30" onClick={() => setConsent(false)}>Not now</button>
              <button className="rounded-lg bg-green-700 font-bold text-white" onClick={() => { localStorage.setItem("sakshi.micConsent", p.sarvam ? "cloud" : "browser"); setConsent(false); void listen(); }}>Allow</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

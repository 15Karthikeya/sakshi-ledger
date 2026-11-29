import { useEffect, useMemo, useRef, useState } from "react";
import type { DraftView, Reply } from "../conversation/controller";
import { summarize } from "../domain/ledger";
import { formatINR } from "../domain/money";
import { balanceText } from "../domain/statement";
import { ui, workLabel } from "../i18n/ui";
import { IndexedDbRepository } from "../storage/repository";
import type { Tab } from "./App";
import { PRACTICE, type Mode } from "./session";
import type { Shared } from "./shared";
import { cloudReadbackAllowed, microphoneLease } from "./voice";
import { VoiceConsent } from "./VoiceConsent";
import { cloudUnderstandingAllowed } from "../nlu/hybrid";
import type { LiveVoiceSession } from "../voice/liveSession";

interface Props extends Shared {
  settings: boolean;
  mode: Mode;
  setMode: (m: Mode) => void;
  setTab: (t: Tab) => void;
  setStatementFor: (id?: string) => void;
  sarvam: boolean;
  llm: boolean;
  livekit: boolean;
  setWorkerName: (n: string) => void;
}
type CaptureStage = "idle" | "permission" | "listening" | "transcribing";
export default function Speak(p: Props) {
  const { session, lang, employers, txs, kit, metrics } = p,
    t = ui(lang);
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [stage, setStage] = useState<CaptureStage>("idle");
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [consent, setConsent] = useState<number | null>(null);
  const [fallback, setFallback] = useState<number | null>(null);
  const [cloudReadback, setCloudReadback] = useState(cloudReadbackAllowed);
  const [cloudUnderstanding, setCloudUnderstanding] = useState(
    cloudUnderstandingAllowed,
  );
  const interpretation = useRef<AbortController | null>(null);
  const liveSession = useRef<LiveVoiceSession | null>(null);
  const liveRequest = useRef<AbortController | null>(null);
  const [live, setLive] = useState(false);
  const [liveConsent, setLiveConsent] = useState(false);
  const [meterVisible, setMeterVisible] = useState(false);
  const meterRef = useRef<HTMLDivElement>(null);
  const speechToken = useRef(0),
    token = useRef(0),
    processing = useRef(false);
  const capture = useRef<AbortController | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function stopLive() {
    liveRequest.current?.abort();
    liveRequest.current = null;
    liveSession.current?.close();
    liveSession.current = null;
    setLive(false);
  }

  function stopSpeech() {
    speechToken.current++;
    kit.playback.stop();
    setSpeaking(false);
  }
  function cancelCapture() {
    if (capture.current && !capture.current.signal.aborted)
      metrics.outcome("capture_canceled");
    capture.current?.abort();
    capture.current = null;
    setStage("idle");
    setMeterVisible(false);
    session.controller.endListening();
  }
  useEffect(() => {
    setStage("idle");
    setSpeaking(false);
    setError("");
    setConsent(null);
    setFallback(null);
    return () => {
      token.current++;
      speechToken.current++;
      capture.current?.abort();
      interpretation.current?.abort();
      stopLive();
      capture.current = null;
      kit.playback.stop();
      session.controller.endListening();
    };
  }, [session, kit, lang]);
  useEffect(() => {
    setReply(session.controller.reviewCurrent());
    setHeard("");
  }, [session, lang]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) {
        cancelCapture();
        interpretation.current?.abort();
        stopLive();
        stopSpeech();
      }
    };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, [session, kit]);

  const owed = useMemo(() => {
    const out = employers
      .map((e) => summarize(txs, { employerId: e.id }))
      .filter((s) => s.kind === "OUTSTANDING");
    return {
      total: out.reduce((a, s) => a + s.balancePaise, 0),
      count: out.length,
    };
  }, [employers, txs]);
  const recent = useMemo(
    () =>
      [...txs]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 5),
    [txs],
  );
  const nameOf = (id: string) =>
    employers.find((e) => e.id === id)?.name ?? "\u2014";

  async function speak(text: string, endedAt?: number) {
    if (!text || document.hidden) return;
    const current = ++speechToken.current;
    const started = performance.now();
    setSpeaking(true);
    try {
      const completed = await kit.playback.speak(text, lang, () => {
        if (current !== speechToken.current) return;
        metrics.record("ttsFirstAudio", performance.now() - started);
        metrics.record("endToEnd", metrics.since("process"));
        if (endedAt !== undefined)
          metrics.record("speechEndToAudio", performance.now() - endedAt);
      });
      metrics.outcome(completed ? "playback_completed" : "playback_canceled");
    } catch {
      metrics.outcome("playback_failed");
      if (current === speechToken.current) setError(t("Speech unavailable"));
    } finally {
      if (current === speechToken.current) setSpeaking(false);
    }
  }

  async function process(
    text: string,
    endedAt?: number,
    remote?: AbortSignal,
  ): Promise<Reply | undefined> {
    if (processing.current) return;
    processing.current = true;
    if (!remote) stopLive();
    setBusy(true);
    cancelCapture();
    stopSpeech();
    const my = ++token.current;
    if (!session.controller.hasDraft() && endedAt === undefined)
      metrics.mark("task");
    try {
      setHeard(text);
      setError("");
      metrics.mark("process");
      const start = performance.now();
      const request = new AbortController();
      interpretation.current = request;
      const result = await session.controller.handle(
        text,
        remote ? AbortSignal.any([request.signal, remote]) : request.signal,
      );
      if (session.interpretation) {
        metrics.record("understanding", session.interpretation.durationMs);
        metrics.outcome(`understanding_${session.interpretation.outcome}`);
      }
      if (!result.ignored) metrics.record("intent", performance.now() - start);
      // Refresh even if the screen/language changed after an authorized write.
      await p.refresh();
      if (result.ignored || my !== token.current) return;
      setReply(result);
      if (result.navigate) {
        if (!remote) await speak(result.say, endedAt);
        if (my === token.current) {
          p.setStatementFor(result.navigate.employerId);
          p.setTab("statement");
        }
      } else if (!remote) void speak(result.say, endedAt);
      if (
        result.saved ||
        result.navigate ||
        (result.balances && !result.expectsAnswer)
      )
        metrics.record("taskTime", metrics.since("task"));
      return result;
    } catch {
      if (my === token.current) setError(t("Save error"));
    } finally {
      processing.current = false;
      interpretation.current = null;
      setBusy(false);
    }
  }

  async function listen(approved = false, providerIndex = 0) {
    if (liveRequest.current) {
      stopLive();
      return;
    }
    if (processing.current) return;
    if (capture.current) {
      kit.stt.forEach((s) => s.stop());
      return;
    }
    const providerName = kit.stt[providerIndex]?.name;
    if (!providerName) {
      setError(t("Mic unavailable"));
      return;
    }
    let permitted = approved;
    try {
      permitted ||=
        localStorage.getItem("sakshi.micConsent." + providerName) === "on";
    } catch {
      /* consent still works for this turn */
    }
    if (!permitted) {
      setConsent(providerIndex);
      return;
    }
    setFallback(null);
    const request = microphoneLease.acquire();
    if (!request) {
      setError(t("Mic busy"));
      return;
    }
    capture.current = request;
    const generation = token.current,
      mode = session.controller.listeningMode();
    const owns = () =>
      !request.signal.aborted &&
      capture.current === request &&
      generation === token.current;
    stopSpeech();
    session.controller.beginListening();
    setError("");
    setStage("permission");
    setMeterVisible(false);
    if (!session.controller.hasDraft()) metrics.mark("task");
    let lastError: unknown;
    try {
      for (const provider of kit.stt.slice(providerIndex, providerIndex + 1)) {
        if (!owns()) return;
        setStage("permission");
        setMeterVisible(false);
        try {
          const result = await provider.listen({
            lang,
            keyterms: employers.flatMap((e) => [e.name, ...e.aliases]),
            mode,
            signal: request.signal,
            onReady: () => {
              if (owns()) setStage("listening");
            },
            onLevel: (rms) => {
              if (owns()) {
                setMeterVisible(true);
                meterRef.current?.style.setProperty(
                  "--voice-level",
                  String(Math.min(1, rms * 12)),
                );
              }
            },
            onTranscribing: () => {
              if (owns()) {
                setStage("transcribing");
                setMeterVisible(false);
              }
            },
          });
          if (!owns()) return;
          capture.current = null;
          microphoneLease.release(request);
          setStage("idle");
          setMeterVisible(false);
          metrics.record("endpointDelay", result.endpointDelayMs);
          metrics.record("stt", result.sttMs);
          if (result.aborted) {
            session.controller.endListening();
            return;
          }
          if (result.text.trim()) {
            metrics.outcome("capture_completed");
            await process(result.text.trim(), result.speechEndedAt);
          } else {
            metrics.outcome("no_speech");
            session.controller.endListening();
            setError(t("No speech"));
          }
          return;
        } catch (error) {
          if (!owns()) return;
          lastError = error;
          if (
            error instanceof Error &&
            /NotAllowed|Permission|not-allowed|denied/i.test(
              `${error.name} ${error.message}`,
            )
          )
            break;
        }
      }
      if (owns()) {
        metrics.outcome("capture_failed");
        if (kit.stt[providerIndex + 1]) setFallback(providerIndex + 1);
        session.controller.endListening();
        setError(
          t(
            !kit.stt.length
              ? "Mic unavailable"
              : lastError instanceof Error &&
                  /NotAllowed|Permission|not-allowed|denied/i.test(
                    `${lastError.name} ${lastError.message}`,
                  )
                ? "Mic denied"
                : "Mic error",
          ),
        );
      }
    } finally {
      microphoneLease.release(request);
      if (capture.current === request) {
        capture.current = null;
        setStage("idle");
        setMeterVisible(false);
      }
    }
  }

  async function deleteAll() {
    if (processing.current || !window.confirm(t("Delete confirm"))) return;
    processing.current = true;
    setBusy(true);
    cancelCapture();
    stopLive();
    stopSpeech();
    token.current++;
    try {
      await new IndexedDbRepository().clearAll();
      session.controller.cancel();
      try {
        localStorage.removeItem("sakshi.micConsent");
        localStorage.removeItem("sakshi.micConsent.sarvam");
        localStorage.removeItem("sakshi.micConsent.browser");
        localStorage.removeItem("sakshi.cloudReadback");
        localStorage.removeItem("sakshi.cloudUnderstanding");
        setCloudReadback(false);
        setCloudUnderstanding(false);
      } catch {
        /* optional preference */
      }
      p.setWorkerName("");
      if (nameRef.current) nameRef.current.value = "";
      setTyped("");
      setHeard("");
      setReply(null);
      await p.refresh();
    } catch {
      setError(t("Delete error"));
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  async function startLive() {
    const request = new AbortController();
    liveRequest.current = request;
    setLiveConsent(false);
    p.setTab("speak");
    cancelCapture();
    stopSpeech();
    setError("");
    setLive(true);
    try {
      const { LiveVoiceSession } = await import("../voice/liveSession");
      if (request.signal.aborted || document.hidden) {
        setLive(false);
        return;
      }
      const voice = new LiveVoiceSession(
        async (input, signal) => {
          const result = await process(input.text, undefined, signal);
          return { say: result?.say ?? "", ignored: result?.ignored };
        },
        () => {
          if (liveRequest.current === request) {
            setLive(false);
            liveSession.current = null;
            liveRequest.current = null;
          }
        },
      );
      liveSession.current = voice;
      await voice.start(lang);
      if (request.signal.aborted) voice.close();
    } catch {
      const canceled = request.signal.aborted;
      if (liveRequest.current === request) stopLive();
      if (!canceled) {
        setLive(false);
        setError(t("Live voice failed"));
      }
    }
  }

  useEffect(() => {
    if (p.settings) {
      cancelCapture();
      stopLive();
      stopSpeech();
      interpretation.current?.abort();
    }
  }, [p.settings]);

  const d: DraftView | undefined = reply?.draft;
  const labels =
    lang === "te-IN"
      ? {
          owed: "మీకు రావాల్సిన జీతం",
          tap: "నొక్కి మాట్లాడండి",
          listening: "వింటోంది… ఆపడానికి నొక్కండి",
          speaking: "చెబుతోంది… ఆపడానికి నొక్కండి",
          hint: "శర్మ గారి ఇంట్లో 500 రూపాయల పని చేశాను",
          type: "ఇక్కడ టైప్ చేయండి…",
          send: "పంపండి",
          confirm: "సరిచూడండి",
          save: "అవును, సేవ్ చేయండి",
          cancel: "రద్దు",
          saved: "సేవ్ అయింది",
        }
      : lang === "hi-IN"
        ? {
            owed: "आपकी बाकी मज़दूरी",
            tap: "दबाकर बोलें",
            listening: "सुन रही हूँ… रोकने के लिए दबाएँ",
            speaking: "बोल रही हूँ… रोकने के लिए दबाएँ",
            hint: "शर्मा जी के घर 500 रुपये का काम किया",
            type: "यहाँ लिखें…",
            send: "भेजें",
            confirm: "पुष्टि करें",
            save: "हाँ, दर्ज करें",
            cancel: "रद्द करें",
            saved: "दर्ज हो गया",
          }
        : {
            owed: "Your remaining wages",
            tap: "Tap and speak",
            listening: "Listening… tap to stop",
            speaking: "Speaking… tap to stop",
            hint: "For example: I earned ₹500 working for Sharma",
            type: "Or type here…",
            send: "Send",
            confirm: "Please confirm",
            save: "Yes, save",
            cancel: "Cancel",
            saved: "Saved",
          };

  const status =
    stage === "permission"
      ? t("Permission waiting")
      : stage === "transcribing"
        ? t("Waiting")
        : stage === "listening"
          ? labels.listening
          : speaking
            ? labels.speaking
            : busy
              ? t("Waiting")
              : labels.tap;
  const captureActive = stage !== "idle";
  const inputDisabled = busy || stage === "transcribing";
  return (
    <section className={p.settings ? "preferences-screen" : "speak-screen"}>
      {!p.settings && (
        <>
          {p.mode === "practice" && (
            <button className="text-link" onClick={() => p.setMode("real")}>
              {t("Exit practice")}
            </button>
          )}
          <div className="screen-intro">
            <p>
              {lang === "te-IN"
                ? "మీ పని. మీ లెక్క."
                : lang === "hi-IN"
                  ? "आपका काम। आपका हिसाब।"
                  : "Your work. Your record."}
            </p>
            <h2>
              {lang === "te-IN"
                ? "ఈ రోజు లెక్క చెప్పండి"
                : lang === "hi-IN"
                  ? "आज का हिसाब बताइए"
                  : "Keep track of today"}
            </h2>
          </div>
          <div className="wage-summary">
            <p className="text-sm text-ink/80">{labels.owed}</p>
            <p className="balance-display">{formatINR(owed.total)}</p>
            <p className="text-sm text-ink/80">
              {t("Employer count")}: {owed.count}
            </p>
          </div>
          <div className="voice-stage flex flex-col items-center">
            <button
              disabled={busy && !speaking}
              aria-label={status}
              aria-pressed={captureActive || speaking}
              onClick={() =>
                stage === "transcribing" || stage === "permission"
                  ? cancelCapture()
                  : speaking
                    ? stopSpeech()
                    : void listen()
              }
              className={`voice-button flex h-32 w-32 items-center justify-center rounded-full bg-brand-700 text-white ${stage === "listening" ? "pulse-ring" : ""}`}
            >
              {speaking ||
              stage === "transcribing" ||
              stage === "permission" ? (
                <span aria-hidden="true" className="text-4xl">
                  &#9632;
                </span>
              ) : (
                <svg
                  aria-hidden="true"
                  width="44"
                  height="44"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                >
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
                </svg>
              )}
            </button>
            <div
              ref={meterRef}
              hidden={!meterVisible}
              className="voice-meter"
              aria-hidden="true"
            >
              {[0.45, 0.8, 1, 0.8, 0.45].map((scale, i) => (
                <span
                  key={i}
                  style={{
                    transform: `scaleY(calc(.2 + var(--voice-level, 0) * ${scale}))`,
                  }}
                />
              ))}
            </div>
            <p
              role="status"
              aria-live="polite"
              className="mt-4 text-lg font-semibold"
            >
              {status}
            </p>
            {captureActive ? (
              <button className="text-sm underline" onClick={cancelCapture}>
                {t("Cancel")}
              </button>
            ) : (
              <p className="mt-2 text-sm text-ink/80">
                &ldquo;{labels.hint}&rdquo;
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="error-note mt-4">
              {error}
            </p>
          )}
          {live && (
            <button className="secondary-button mt-4" onClick={stopLive}>
              {t("End voice conversation")}
            </button>
          )}
          {live && (
            <p className="mt-2 text-sm" role="status">
              {t("Live voice active")}
            </p>
          )}
          {fallback !== null && stage === "idle" && (
            <button
              className="secondary-button mt-3"
              onClick={() => setConsent(fallback)}
            >
              {t("Try browser voice")}
            </button>
          )}
          {heard && (
            <p className="mt-4 break-words text-sm text-ink/80">
              {t("Heard")}:{" "}
              <span className="text-ink">&ldquo;{heard}&rdquo;</span>
            </p>
          )}
          {d && (
            <div className="review-card mt-4 rounded-2xl border-2 border-brand-700 bg-white p-4">
              <p className="text-sm font-semibold text-brand-700">
                {t("Not saved")}
              </p>
              <h2 className="text-xl font-bold">
                {d.employerName ?? t("Employer")}
              </h2>
              {d.earnedPaise !== undefined && (
                <p>
                  {t("Earned")}: <b>{formatINR(d.earnedPaise)}</b>{" "}
                  {d.work ? workLabel(lang, d.work) : ""}
                </p>
              )}
              {d.paidPaise !== undefined && (
                <p>
                  {t("Received")}: <b>{formatINR(d.paidPaise)}</b>
                </p>
              )}
              <p>
                {t(d.deltaPaise >= 0 ? "Pending change" : "Advance")}:{" "}
                <b>{formatINR(Math.abs(d.deltaPaise))}</b>
              </p>
              <p>
                {t("Date")}: {d.date}
              </p>
              <p className="mt-2 text-sm text-ink/80">{t("Change hint")}</p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {reply?.phase === "CONFIRMING" && (
                  <button
                    disabled={inputDisabled}
                    onClick={() => void process("yes")}
                    className="primary-button"
                  >
                    {labels.save}
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => void process("cancel")}
                  className="secondary-button"
                >
                  {labels.cancel}
                </button>
              </div>
            </div>
          )}
          {reply && (
            <p className="mt-4 text-lg" role="status">
              {reply.say}
            </p>
          )}
          {reply?.saved && !reply.alreadySaved && (
            <p className="mt-3 rounded-xl bg-brand-100 p-3 font-semibold text-brand-800">
              &#10003; {labels.saved}
            </p>
          )}
          {reply?.balances && (
            <ul className="mt-3 space-y-2">
              {reply.balances.map((b) => (
                <li key={b.employerId}>
                  {b.name}: {balanceText(b.balancePaise, lang)}
                </li>
              ))}
            </ul>
          )}
          <label
            htmlFor="typed-command"
            className="mt-5 block text-sm font-semibold"
          >
            {t("Type command")}
          </label>
          <form
            className="command-form mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim() && !inputDisabled) {
                void process(typed.trim());
                setTyped("");
              }
            }}
          >
            <input
              id="typed-command"
              disabled={inputDisabled}
              value={typed}
              maxLength={1000}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={labels.type}
              className="min-w-0 flex-1 px-3"
            />
            <button
              disabled={inputDisabled || !typed.trim()}
              className="primary-button px-4"
            >
              {labels.send}
            </button>
          </form>
          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">
                {t(
                  p.mode === "practice"
                    ? "Practice examples"
                    : "Recent activity",
                )}
              </h2>
              <button className="text-link" onClick={() => p.setTab("ledger")}>
                {t("View ledger")} <span aria-hidden="true">→</span>
              </button>
            </div>
            {p.mode === "practice" ? (
              <div className="mt-3 grid grid-cols-2 gap-3">
                {PRACTICE.map((x, i) => (
                  <button
                    disabled={inputDisabled}
                    key={x.id}
                    className="secondary-button px-2 text-sm"
                    onClick={() => void process(x.text)}
                  >
                    {t(
                      (
                        [
                          "Practice work",
                          "Practice payment",
                          "Practice balance",
                          "Practice statement",
                        ] as const
                      )[i],
                    )}
                  </button>
                ))}
                <p className="col-span-2 text-sm text-ink/80">
                  {t("Practice help")}
                </p>
              </div>
            ) : (
              <ul className="mt-3 space-y-3">
                {!recent.length && (
                  <li className="empty-state">{t("No entries")}</li>
                )}
                {recent.map((row) => (
                  <li className="activity-row" key={row.id}>
                    <span>
                      {nameOf(row.employerId)}
                      <small>
                        {row.effectiveDate} &middot;{" "}
                        {t(
                          row.type === "PAYMENT_RECEIVED"
                            ? "Received"
                            : row.type === "WORK_LOGGED"
                              ? "Work"
                              : row.type === "REVERSAL"
                                ? "Reversal"
                                : "Correction",
                        )}
                      </small>
                    </span>
                    <b>{formatINR(row.amountPaise)}</b>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {p.settings && (
        <div className="settings-panel">
          <h3>
            {lang === "te-IN"
              ? "మీ వివరాలు & ప్రాధాన్యతలు"
              : lang === "hi-IN"
                ? "आपकी जानकारी और प्राथमिकताएँ"
                : "Your details & preferences"}
          </h3>
          <div className="grid gap-4 py-3">
            <p className="text-sm" role="status">
              {t(
                session.interpretation?.engine === "llm"
                  ? "Cloud understanding active"
                  : "Local understanding active",
              )}
            </p>
            <label className="consent-setting">
              <input
                type="checkbox"
                disabled={!p.llm}
                checked={cloudUnderstanding}
                onChange={(e) => {
                  interpretation.current?.abort();
                  try {
                    localStorage.setItem(
                      "sakshi.cloudUnderstanding",
                      e.target.checked ? "on" : "off",
                    );
                  } catch {
                    /* denied by default */
                  }
                  setCloudUnderstanding(cloudUnderstandingAllowed());
                }}
              />
              <span>
                {t("Allow cloud understanding")}
                <small className="block">{t("Understanding privacy")}</small>
              </span>
            </label>
            <label className="field-label">
              {t("Your name")}
              <input
                ref={nameRef}
                defaultValue={p.workerName}
                maxLength={100}
                onBlur={(e) => p.setWorkerName(e.target.value.trim())}
              />
            </label>
            <p className="text-sm">
              {t(p.sarvam ? "Cloud privacy" : "Browser privacy")}
            </p>
            <label className="consent-setting">
              <input
                type="checkbox"
                checked={cloudReadback}
                onChange={(e) => {
                  stopSpeech();
                  stopLive();
                  try {
                    localStorage.setItem(
                      "sakshi.cloudReadback",
                      e.target.checked ? "on" : "off",
                    );
                  } catch {
                    /* remain denied if preference cannot be stored */
                  }
                  setCloudReadback(cloudReadbackAllowed());
                }}
              />
              <span>
                {t("Allow cloud readback")}
                <small className="block">{t("Cloud readback privacy")}</small>
              </span>
            </label>
            <p className="text-sm">{t("Local records")}</p>
            <details>
              <summary>{t("Voice timings")}</summary>
              <p className="text-sm">{t("Timing help")}</p>
              <pre className="overflow-x-auto rounded bg-white p-2 text-xs">
                {JSON.stringify(
                  {
                    timings: metrics.summary(),
                    outcomes: metrics.outcomeSummary(),
                  },
                  null,
                  1,
                )}
              </pre>
            </details>
            {p.mode === "real" && (
              <div className="border-t border-red-700/20 pt-4">
                <button
                  disabled={busy}
                  className="danger-button w-full"
                  onClick={() => void deleteAll()}
                >
                  {t("Delete all")}
                </button>
              </div>
            )}
          </div>
          <div className="preference-group">
            <h3>{t("Try practice")}</h3>{" "}
            <button
              disabled={busy}
              className="text-sm font-semibold text-brand-700 underline"
              onClick={() => {
                p.setMode(p.mode === "real" ? "practice" : "real");
                p.setTab("speak");
              }}
            >
              {t(p.mode === "real" ? "Try practice" : "Exit practice")}
            </button>
          </div>
          {p.livekit && (
            <div className="preference-group">
              {p.livekit && (
                <button
                  className="secondary-button mt-4 w-full"
                  disabled={busy || captureActive}
                  onClick={() => (live ? stopLive() : setLiveConsent(true))}
                >
                  {t(
                    live
                      ? "End voice conversation"
                      : "Start voice conversation",
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {consent !== null && (
        <VoiceConsent
          lang={lang}
          cloud={kit.stt[consent]?.name === "sarvam"}
          close={() => setConsent(null)}
          allow={() => {
            try {
              localStorage.setItem(
                "sakshi.micConsent." + kit.stt[consent]?.name,
                "on",
              );
            } catch {
              /* consent applies to this turn */
            }
            setConsent(null);
            void listen(true, consent);
          }}
        />
      )}
      {liveConsent && (
        <VoiceConsent
          lang={lang}
          cloud
          help={t("Live voice privacy")}
          close={() => setLiveConsent(false)}
          allow={() => void startLive()}
        />
      )}
    </section>
  );
}

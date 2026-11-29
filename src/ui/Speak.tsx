import {
  Mic,
  Square,
  Send,
  ChevronDown,
  ChevronUp,
  AudioLines,
  ArrowDownLeft,
  Plus,
  ChevronRight,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { DraftView, Reply } from "../conversation/controller";
import { summarize } from "../domain/ledger";
import { formatINR } from "../domain/money";
import { StatusBadge, SummaryCard } from "./primitives";
import { ui, workLabel } from "../i18n/ui";
import { IndexedDbRepository } from "../storage/repository";
import type { Tab } from "./App";
import { PRACTICE, type Mode } from "./session";
import type { Shared } from "./shared";
import { cloudReadbackAllowed, microphoneLease } from "./voice";
import { VoiceConsent } from "./VoiceConsent";
import { cloudUnderstandingAllowed } from "./voice";
import { NotebookGateway } from "../conversation/notebookGateway";
import type { VoiceSession } from "../voice/session";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}
interface Props extends Shared {
  openTransaction: (id: string) => void;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  settings: boolean;
  mode: Mode;
  setMode: (m: Mode) => void;
  setTab: (t: Tab) => void;
  setStatementFor: (
    id?: string,
    period?: { from?: string; to?: string },
  ) => void;
  livekit: boolean;
  setWorkerName: (n: string) => void;
}
type CaptureStage = "idle" | "permission" | "listening" | "transcribing";
export default function Speak(p: Props) {
  const { session, lang, employers, txs, kit, metrics } = p,
    t = ui(lang);
  const chatRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [following, setFollowing] = useState(true);
  const [reply, setReply] = useState<Reply | null>(null);
  // Manual disclosure belongs to the user across subsequent voice/text turns.
  const manuallyClosed = useRef(false);
  const openNewTurn = () => {
    if (!manuallyClosed.current) setExpanded(true);
  };
  const [stage, setStage] = useState<CaptureStage>("idle");
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (following && chatRef.current)
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [p.messages, reply, busy, p.settings, following, expanded]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [consent, setConsent] = useState<number | null>(null);
  const [fallback, setFallback] = useState<number | null>(null);
  const [cloudReadback, setCloudReadback] = useState(cloudReadbackAllowed);
  const [cloudUnderstanding, setCloudUnderstanding] = useState(
    cloudUnderstandingAllowed,
  );
  const interpretation = useRef<AbortController | null>(null);
  const liveSession = useRef<VoiceSession | null>(null);
  const runtimeUnavailableUntil = useRef(0);
  const gateway = useRef<NotebookGateway | null>(null);
  const liveRequest = useRef<AbortController | null>(null);
  const [live, setLive] = useState(false);
  const [liveConsent, setLiveConsent] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [meterVisible, setMeterVisible] = useState(false);
  const meterRef = useRef<HTMLDivElement>(null);
  const speechToken = useRef(0),
    token = useRef(0),
    processing = useRef(false);
  const capture = useRef<AbortController | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function stopLive() {
    gateway.current?.close();
    gateway.current = null;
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
  const received = useMemo(() => summarize(txs).receivedPaise, [txs]);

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
    fromCapture = false,
  ): Promise<Reply | undefined> {
    if (processing.current) return;
    const generationAtStart = token.current;
    if (
      !fromCapture &&
      !remote &&
      p.livekit &&
      Date.now() >= runtimeUnavailableUntil.current &&
      cloudUnderstandingAllowed() &&
      !liveSession.current
    )
      await startLive(true);
    if (generationAtStart !== token.current || document.hidden) return;
    if (!fromCapture && !remote && liveSession.current) {
      openNewTurn();
      setError("");
      try {
        await liveSession.current.sendText(text);
      } catch {
        setError(t("Live voice failed"));
      }
      return;
    }
    processing.current = true;
    if (!fromCapture && !remote) openNewTurn();
    if (!remote) stopLive();
    setBusy(true);
    cancelCapture();
    stopSpeech();
    const my = ++token.current;
    if (!session.controller.hasDraft() && endedAt === undefined)
      metrics.mark("task");
    try {
      p.setMessages((rows) =>
        [
          ...rows,
          { id: crypto.randomUUID(), role: "user" as const, text },
        ].slice(-60),
      );
      setFollowing(true);
      setError("");
      metrics.mark("process");
      const start = performance.now();
      const request = new AbortController();
      interpretation.current = request;
      const result = await session.controller.handle(
        text,
        remote ? AbortSignal.any([request.signal, remote]) : request.signal,
      );
      if (!result.ignored) metrics.record("intent", performance.now() - start);
      // Refresh even if the screen/language changed after an authorized write.
      await p.refresh();
      if (result.ignored || my !== token.current) return;
      setReply(result);
      if (result.say)
        p.setMessages((rows) =>
          [
            ...rows,
            {
              id: crypto.randomUUID(),
              role: "assistant" as const,
              text: result.say,
            },
          ].slice(-60),
        );
      if (result.navigate) {
        if (!remote) await speak(result.say, endedAt);
        if (my === token.current) {
          p.setStatementFor(result.navigate.employerId, result.navigate.period);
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
    openNewTurn();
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
            await process(
              result.text.trim(),
              result.speechEndedAt,
              undefined,
              true,
            );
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
        localStorage.removeItem("sakshi.micConsent.livekit.v1");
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
      setReply(null);
      p.setMessages([]);
      await p.refresh();
    } catch {
      setError(t("Delete error"));
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  async function startLive(textOnly = false) {
    if (liveRequest.current) return;
    const request = new AbortController();
    liveRequest.current = request;
    setLiveConsent(false);
    setLiveReady(false);
    p.setTab("speak");
    cancelCapture();
    stopSpeech();
    setError("");
    openNewTurn();
    setLive(true);
    try {
      const { VoiceSession } = await import("../voice/session");
      if (request.signal.aborted || document.hidden) return;
      const append = (id: string, role: "user" | "assistant", text: string) => {
        if (request.signal.aborted) return;
        p.setMessages((rows) =>
          [...rows.filter((row) => row.id !== id), { id, role, text }].slice(
            -60,
          ),
        );
        setFollowing(true);
      };
      const notebook = new NotebookGateway(
        session.controller,
        async (result) => {
          await p.refresh();
          if (request.signal.aborted) return;
          setReply(result);
          if (result.navigate) {
            p.setStatementFor(
              result.navigate.employerId,
              result.navigate.period,
            );
            p.setTab("statement");
          }
        },
        (id, text) => append(id, "user", text),
      );
      gateway.current = notebook;
      const voice = new VoiceSession({
        notebook: (value) => notebook.handle(value),
        message: append,
        state: (state) => {
          if (request.signal.aborted) return;
          setSpeaking(state === "speaking");
          setBusy(state === "thinking" || state === "executing");
        },
        userStarted: () => {
          if (!request.signal.aborted) openNewTurn();
        },
        ended: () => {
          notebook.close();
          if (liveRequest.current === request) {
            setLive(false);
            setBusy(false);
            setSpeaking(false);
            liveSession.current = null;
            liveRequest.current = null;
          }
        },
      });
      liveSession.current = voice;
      await voice.start(lang, textOnly, !textOnly || cloudReadbackAllowed());
      if (request.signal.aborted) voice.close();
      else setLiveReady(true);
    } catch {
      const canceled = request.signal.aborted;
      if (liveRequest.current === request) stopLive();
      if (!canceled) {
        runtimeUnavailableUntil.current = Date.now() + 30000;
        setLive(false);
        setError(t("Live voice failed"));
        if (!textOnly && kit.stt.length) setFallback(0);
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
              : live
                ? liveReady
                  ? labels.listening
                  : t("Waiting")
                : labels.tap;
  const captureActive = stage !== "idle";
  const handleVoiceAction = () => {
    if (live) stopLive();
    else if (stage === "transcribing" || stage === "permission")
      cancelCapture();
    else if (speaking) stopSpeech();
    else if (p.livekit && stage === "idle") {
      let approved = false;
      try {
        approved =
          localStorage.getItem("sakshi.micConsent.livekit.v1") === "on";
      } catch {
        /* consent works for this conversation */
      }
      if (approved) void startLive();
      else setLiveConsent(true);
    } else void listen();
  };

  useEffect(() => {
    if (!manuallyClosed.current && (captureActive || speaking || live || busy))
      setExpanded(true);
  }, [captureActive, speaking, live, busy]);
  const totals = useMemo(() => summarize(txs), [txs]);
  const recent = useMemo(
    () =>
      [...txs]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8),
    [txs],
  );
  const inputDisabled = busy || stage === "transcribing";
  return (
    <section
      className={p.settings ? "preferences-screen" : "conversation-screen"}
    >
      {!p.settings && (
        <>
          <div
            className="conversation-totals"
            aria-label={t("All saved records")}
          >
            <SummaryCard
              label={t("Total earned")}
              value={formatINR(totals.earnedPaise)}
            />
            <SummaryCard
              label={t("Received so far")}
              value={formatINR(received)}
              tone="received"
            />
            <SummaryCard
              label={t("To collect")}
              value={formatINR(owed.total)}
              tone="pending"
              balance
            />
          </div>
          <div
            className={`voice-panel ${expanded ? "expanded" : "collapsed"}`}
            data-voice-state={
              error
                ? "error"
                : speaking
                  ? "speaking"
                  : busy
                    ? "thinking"
                    : live && !liveReady
                      ? "connecting"
                      : captureActive || live
                        ? "listening"
                        : "ready"
            }
          >
            <div className="conversation-heading">
              <div>
                <h2>{t("Speak")}</h2>
                <span
                  id="voice-state"
                  className="conversation-state"
                  role="status"
                >
                  <StatusBadge
                    tone={
                      error
                        ? "error"
                        : captureActive || speaking || live || busy
                          ? "primary"
                          : "neutral"
                    }
                  >
                    {error
                      ? t("Voice unavailable")
                      : speaking
                        ? t("Speaking")
                        : busy
                          ? t("Thinking")
                          : live && !liveReady
                            ? t("Connecting")
                            : captureActive || live
                              ? t("Listening")
                              : t("Ready")}
                  </StatusBadge>
                </span>
              </div>
              <button
                type="button"
                className={`voice-orbit ${captureActive || speaking || live ? "is-active" : ""}`}
                aria-label={t("Voice control")}
                aria-describedby="voice-state"
                aria-pressed={captureActive || speaking || live}
                disabled={busy && !speaking && !live && !captureActive}
                onClick={handleVoiceAction}
              >
                {captureActive || live ? (
                  <Square aria-hidden="true" size={18} />
                ) : (
                  <Mic aria-hidden="true" size={21} />
                )}
              </button>
              <button
                className="voice-expand"
                aria-expanded={expanded}
                aria-controls="speak-conversation"
                aria-label={t(expanded ? "Collapse voice" : "Expand voice")}
                onClick={() => {
                  manuallyClosed.current = expanded;
                  setExpanded(!expanded);
                }}
              >
                {expanded ? (
                  <ChevronUp aria-hidden="true" size={21} />
                ) : (
                  <ChevronDown aria-hidden="true" size={21} />
                )}
              </button>
            </div>
            <div className="conversation-fade" aria-hidden="true" />
            {!expanded && (
              <p className="voice-caption" aria-live="polite">
                {p.messages.at(-1)?.text ??
                  t("Tell Sakshi about your work or a payment.")}
              </p>
            )}
            <div
              ref={chatRef}
              className="conversation-log"
              id="speak-conversation"
              hidden={!expanded}
              role="log"
              aria-label={t("Your conversation")}
              aria-live="polite"
              aria-relevant="additions"
              onScroll={(e) => {
                const el = e.currentTarget;
                setFollowing(
                  el.scrollHeight - el.scrollTop - el.clientHeight < 70,
                );
              }}
            >
              {!p.messages.length && (
                <div className="conversation-welcome">
                  <span className="welcome-symbol" aria-hidden="true">
                    <AudioLines size={24} />
                  </span>
                  <h3>{t("Speak naturally")}</h3>
                  <p>{t("Tell Sakshi about your work or a payment.")}</p>
                  <p className="example-entry">“{labels.hint}”</p>
                </div>
              )}
              {p.messages.map((message) => (
                <div key={message.id} className={`chat-line ${message.role}`}>
                  <span className="chat-author">
                    {message.role === "user" ? t("You") : "Sakshi"}
                  </span>
                  <p>{message.text}</p>
                </div>
              ))}
              {busy && (
                <div className="chat-line assistant">
                  <span className="chat-author">Sakshi</span>
                  <p className="thinking-dots" aria-label={t("Waiting")}>
                    <i />
                    <i />
                    <i />
                  </p>
                </div>
              )}
              {reply?.queryResult && reply.queryResult.rows.length > 1 && (
                <div className="query-breakdown">
                  {reply.queryResult.rows.map((row) => (
                    <div key={row.employerId}>
                      <span>{row.name}</span>
                      <strong>{formatINR(row.valuePaise)}</strong>
                    </div>
                  ))}
                </div>
              )}
              {d && (
                <div className="review-card">
                  <div className="review-heading">
                    <strong>{t("Review entry")}</strong>
                    <StatusBadge tone="pending">{t("Not saved")}</StatusBadge>
                  </div>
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
                    {t("Date")}: {d.date}
                  </p>
                  <p className="review-hint">{t("Change hint")}</p>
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
            </div>
            {expanded && !following && (
              <button
                className="new-messages"
                onClick={() => setFollowing(true)}
              >
                {t("New messages")} ↓
              </button>
            )}
            {error && (
              <p role="alert" className="error-note">
                {error}
              </p>
            )}
            {fallback !== null && stage === "idle" && (
              <button
                className="text-link"
                onClick={() => setConsent(fallback)}
              >
                {t("Try browser voice")}
              </button>
            )}
            {live && (
              <p className="live-status" role="status">
                {t("Live voice active")}
              </p>
            )}
            {p.mode === "practice" && (
              <div className="practice-tools">
                <button className="text-link" onClick={() => p.setMode("real")}>
                  {t("Exit practice")}
                </button>
                {PRACTICE.map((x, i) => (
                  <button
                    key={x.id}
                    className="period-chip"
                    disabled={inputDisabled}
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
              </div>
            )}
            <form
              className="chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim() && !inputDisabled) {
                  void process(typed.trim());
                  setTyped("");
                }
              }}
            >
              <button
                type="button"
                className={`mic-action ${captureActive || speaking || live ? "recording" : ""}`}
                disabled={busy && !speaking && !live && !captureActive}
                aria-label={live ? t("End voice conversation") : status}
                aria-pressed={captureActive || speaking || live}
                onClick={handleVoiceAction}
              >
                {captureActive || speaking || live ? (
                  <Square aria-hidden="true" size={19} />
                ) : (
                  <Mic aria-hidden="true" size={21} />
                )}
              </button>
              <label className="sr-only" htmlFor="typed-command">
                {t("Type command")}
              </label>
              <input
                id="typed-command"
                disabled={inputDisabled}
                value={typed}
                maxLength={1000}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={labels.type}
                autoComplete="off"
              />
              <button
                className="send-action"
                disabled={inputDisabled || !typed.trim()}
                aria-label={labels.send}
              >
                <Send aria-hidden="true" size={20} />
              </button>
            </form>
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
          </div>
          <section className="recent-updates">
            <div className="section-label">
              <h2>{t("Recent updates")}</h2>
              <button className="text-link" onClick={() => p.setTab("ledger")}>
                {t("View ledger")} →
              </button>
            </div>
            {!recent.length && <p className="empty-state">{t("No entries")}</p>}
            <ul>
              {recent.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className="recent-entry"
                    onClick={() => p.openTransaction(row.id)}
                  >
                    <span
                      className={`update-symbol ${row.type === "PAYMENT_RECEIVED" ? "payment" : ""}`}
                      aria-hidden="true"
                    >
                      {row.type === "PAYMENT_RECEIVED" ? (
                        <ArrowDownLeft size={17} />
                      ) : (
                        <Plus size={17} />
                      )}
                    </span>
                    <div>
                      <strong>
                        {employers.find((e) => e.id === row.employerId)?.name ??
                          "—"}
                      </strong>
                      <small>
                        {row.effectiveDate} ·{" "}
                        {t(
                          row.type === "PAYMENT_RECEIVED"
                            ? "Payment received"
                            : row.type === "REVERSAL"
                              ? "Reversal"
                              : "Work recorded",
                        )}
                      </small>
                    </div>
                    <b
                      className={
                        row.type === "PAYMENT_RECEIVED"
                          ? "received-text"
                          : "pending-text"
                      }
                    >
                      {formatINR(row.amountPaise)}
                    </b>
                    <ChevronRight aria-hidden="true" size={18} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {p.settings && (
        <div className="simple-settings">
          <label className="field-label">
            {t("Your name")}
            <input
              ref={nameRef}
              defaultValue={p.workerName}
              maxLength={100}
              onBlur={(e) => p.setWorkerName(e.target.value.trim())}
            />
          </label>
          <label className="preference-switch">
            <span>
              {t("Read replies aloud")}
              <small>{t("Reply voice privacy")}</small>
            </span>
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
                  /* Off if preferences cannot be saved. */
                }
                setCloudReadback(cloudReadbackAllowed());
              }}
            />
          </label>
          {(p.livekit || cloudUnderstanding) && (
            <label className="preference-switch">
              <span>
                {t("Help understand my words")}
                <small>{t("Word help privacy")}</small>
              </span>
              <input
                type="checkbox"
                checked={cloudUnderstanding}
                disabled={!p.livekit && !cloudUnderstanding}
                onChange={(e) => {
                  interpretation.current?.abort();
                  stopLive();
                  try {
                    localStorage.setItem(
                      "sakshi.cloudUnderstanding",
                      e.target.checked ? "on" : "off",
                    );
                  } catch {
                    /* Off if preferences cannot be saved. */
                  }
                  setCloudUnderstanding(cloudUnderstandingAllowed());
                }}
              />
            </label>
          )}
          <div className="settings-row">
            <span>{t("Try with sample records")}</span>
            <button
              className="text-link"
              disabled={busy}
              onClick={() => {
                p.setMode(p.mode === "real" ? "practice" : "real");
                p.setTab("speak");
              }}
            >
              {t(p.mode === "real" ? "Try practice" : "Exit practice")}
            </button>
          </div>
          <div className="device-note">
            <span>{t("On this device")}</span>
            <p>{t("Local records")}</p>
          </div>
          {p.mode === "real" && (
            <button
              className="danger-link"
              disabled={busy}
              onClick={() => void deleteAll()}
            >
              {t("Delete all")}
            </button>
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
              /* Consent applies to this turn. */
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
          allow={() => {
            try {
              localStorage.setItem("sakshi.micConsent.livekit.v1", "on");
            } catch {
              /* consent works for this conversation */
            }
            void startLive();
          }}
        />
      )}
    </section>
  );
}

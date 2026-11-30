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
  BriefcaseBusiness,
  FileText,
  Lightbulb,
  Wallet,
  UserRound,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useConversationScroll } from "./useConversationScroll";
import type { DraftView, Reply } from "../conversation/controller";
import { summarize } from "../domain/ledger";
import { formatINR } from "../domain/money";
import { StatusBadge, SummaryCard } from "./primitives";
import { ui, workLabel } from "../i18n/ui";
import type { Tab } from "./App";
import type { workspacePreferences } from "./preferences";
import { PRACTICE, type Mode } from "./session";
import type { Shared } from "./shared";
import { microphoneLease } from "./voice";
import { VoiceConsent } from "./VoiceConsent";
import { NotebookGateway } from "../conversation/notebookGateway";
import type { VoiceSession } from "../voice/session";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  turnId?: string;
  order?: number;
  interrupted?: boolean;
}
interface Props extends Shared {
  openTransaction: (id: string) => void;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  settings: boolean;
  active: boolean;
  mode: Mode;
  guest: boolean;
  preferences: ReturnType<typeof workspacePreferences>;
  setMode: (m: Mode) => void;
  setTab: (t: Tab) => void;
  setStatementFor: (
    id?: string,
    period?: { from?: string; to?: string },
  ) => void;
  textReady: boolean;
  speechReady: boolean;
  audioReady: boolean;
  readinessReason: string;
  setWorkerName: (n: string) => void;
}
type CaptureStage = "idle" | "permission" | "listening" | "transcribing";
const exampleIcon = { work: BriefcaseBusiness, payment: ArrowDownLeft, balance: Wallet, statement: FileText };
export default function Speak(p: Props) {
  const { session, lang, employers, txs, kit, metrics, preferences } = p,
    t = ui(lang);
  const cloudUnderstandingAllowed = () => preferences.get("cloudUnderstanding") === "on";
  const chatRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [following, setFollowing] = useState(true);
  const [localReply, setReply] = useState<Reply | null>(null);
  const notebook = session.controller.online;
  const notebookOwner = useRef(notebook);
  notebookOwner.current = notebook;
  const notebookRevision = useSyncExternalStore(notebook.subscribe, notebook.snapshot);
  const [onlineUsed, setOnlineUsed] = useState(false);
  // Manual disclosure belongs to the user across subsequent voice/text turns.
  const manuallyClosed = useRef(false);
  const openNewTurn = () => {
    if (!manuallyClosed.current) setExpanded(true);
  };
  const [stage, setStage] = useState<CaptureStage>("idle");
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const onConversationScroll = useConversationScroll(chatRef, following, setFollowing);
  const [typed, setTyped] = useState("");
  const typedInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState<number | null>(null);
  const [fallback, setFallback] = useState<number | null>(null);
  const [cloudReadback, setCloudReadback] = useState(kit.canReadback);
  const [cloudUnderstanding, setCloudUnderstanding] = useState(
    cloudUnderstandingAllowed,
  );
  const interpretation = useRef<AbortController | null>(null);
  const liveSession = useRef<VoiceSession | null>(null);
  const gateway = useRef<NotebookGateway | null>(null);
  const liveRequest = useRef<AbortController | null>(null);
  const [live, setLive] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [engineState, setEngineState] = useState<import("../voice/starter/state").VoiceState>("idle");
  const [sending, setSending] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [localVoice, setLocalVoice] = useState(false);
  const reply = onlineUsed && !offlineMode && !localVoice ? notebook.currentReply() ?? null : localReply;
  const recovery = onlineUsed && !offlineMode && !localVoice ? notebook.recoveryAction(live) : undefined;
  const hiddenTurns = useRef(new Set<string>());
  const localTurns = useRef(new Set<string>());
  const localDraftMessages = useRef(new Set<string>());
  const automatic = localVoice ? undefined : notebook.automaticRecovery();
  const currentRequestId = notebook.turns().at(-1)?.id;
  const recoveryAllowed = useRef(false);
  const [reconnectAt, setReconnectAt] = useState<number>();
  const [recoveryWake, setRecoveryWake] = useState(0);
  const reconnectAttempts = useRef(0);
  const activeScreen = useRef(p.active && !p.settings);
  activeScreen.current = p.active && !p.settings;
  const reviewCard = useRef<HTMLDivElement>(null);
  const pendingText = useRef<{ id: string; text: string }>();
  const financialAction = useRef(false);
  const liveStart = useRef<Promise<void> | null>(null);
  const [liveConsent, setLiveConsent] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [meterVisible, setMeterVisible] = useState(false);
  const meterRef = useRef<HTMLDivElement>(null);
  const speechToken = useRef(0),
    token = useRef(0),
    processing = useRef(false);
  const capture = useRef<AbortController | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    liveSession.current?.allowCapture(p.active && !p.settings && !document.hidden);
    if (!p.active || p.settings) {
      cancelCapture();
      if (liveRequest.current && !liveReady) stopLive();
    }
  }, [p.active, p.settings]);
  useEffect(() => {
    if (!p.active || p.settings || !expanded || !reply?.review || reply.review.status !== "prepared") return;
    const card = reviewCard.current;
    if (!card || typeof IntersectionObserver === "undefined") return;
    const facts = [...card.querySelectorAll<HTMLElement>("[data-review-fact]")];
    const seen = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting && entry.intersectionRatio >= 0.99) seen.add(entry.target); });
      if (document.visibilityState === "visible" && facts.length && facts.every(fact => seen.has(fact))) notebook.presentReview(reply.review!.id, reply.review!.revision);
    }, { root: chatRef.current, threshold: 1 });
    facts.forEach(fact => observer.observe(fact)); return () => observer.disconnect();
  }, [p.active, p.settings, expanded, reply?.review?.id, reply?.review?.status, notebook, notebookRevision]);
  useEffect(() => {
    const expiresAt = reply?.review?.expiresAt;
    if (!expiresAt || !["prepared", "awaiting_authorization"].includes(reply?.review?.status ?? "")) return;
    const timer = setTimeout(() => notebook.expireReviews(), Math.max(0, expiresAt - Date.now()) + 5);
    return () => clearTimeout(timer);
  }, [reply?.review?.expiresAt, reply?.review?.status, notebook]);
  function stopLive(intentional = true) {
    if (intentional) recoveryAllowed.current = false;
    setReconnectAt(undefined);
    gateway.current?.close();
    gateway.current = null;
    liveRequest.current?.abort();
    liveRequest.current = null;
    liveSession.current?.close();
    liveSession.current = null;
    setLive(false);
    setLiveReady(false);
    setLocalVoice(false);
    const localDraft = session.controller.reviewCurrent();
    if (localVoice && localDraft) setOfflineMode(true);
    setReply(localDraft ?? session.controller.online.currentReply() ?? null);
    setMicEnabled(false);
    setBusy(false);
    setSpeaking(false);
    setEngineState("idle");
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
    setReply(session.controller.online.currentReply() ?? session.controller.reviewCurrent());
  }, [session, lang]);
  useEffect(() => {
    // Practice and real notebooks must not share a pending submission.
    pendingText.current = undefined;
    financialAction.current = false;
    setSending(false);
    setTyped("");
    setOfflineMode(false); setOnlineUsed(false);
    hiddenTurns.current.clear();
    localTurns.current.clear();
    localDraftMessages.current.clear();
  }, [session]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) {
        cancelCapture();
        interpretation.current?.abort();
        liveSession.current?.allowCapture(false);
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

  function recordReceipt(result: Reply, local: boolean) {
    if (!result.saved?.length && !result.alreadySaved && !result.cancelledDraft) return false;
    const draft = result.receiptDraft ?? result.draft;
    const turns = new Set(notebook.turns()
      .filter(turn => draft?.id && turn.draftId === draft.id)
      .map(turn => turn.id));
    if (result.turnId) turns.add(result.turnId);
    turns.forEach(id => hiddenTurns.current.add(id));
    const localMessages = local ? new Set(localDraftMessages.current) : undefined;
    if (local) localDraftMessages.current.clear();
    const earnedDate = draft?.earnedDate ?? draft?.date;
    const receivedDate = draft?.receivedDate ?? draft?.date;
    const splitDates = draft?.earnedPaise !== undefined && draft.paidPaise !== undefined && earnedDate !== receivedDate;
    const detail = draft && [draft.employerName,
      draft.earnedPaise !== undefined && `${t("Earned")} ${formatINR(draft.earnedPaise)}${splitDates ? ` (${earnedDate})` : ""}`,
      draft.paidPaise !== undefined && `${t("Received")} ${formatINR(draft.paidPaise)}${splitDates ? ` (${receivedDate})` : ""}`,
      !splitDates && draft.date].filter(Boolean);
    const label = t(result.cancelledDraft ? "Cancelled" : "Saved");
    const message: ChatMessage = { id: `receipt:${draft?.id ?? result.turnId ?? crypto.randomUUID()}`,
      role: "assistant", text: detail?.length ? [label, ...detail].join(" · ") : result.say.trim() || label };
    p.setMessages(rows => [...rows.filter(row => row.id !== message.id && !localMessages?.has(row.id) &&
      (!row.turnId || !turns.has(row.turnId))), message].slice(-60));
    return true;
  }

  function clearChat() {
    notebook.turns().forEach(turn => hiddenTurns.current.add(turn.id));
    p.messages.forEach(message => { if (message.turnId) hiddenTurns.current.add(message.turnId); });
    localDraftMessages.current.clear();
    p.setMessages([]);
  }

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
    resumeId?: string,
  ): Promise<boolean> {
    const onlineRequested = !!liveSession.current || (!offlineMode && !localVoice && cloudUnderstandingAllowed());
    if (onlineRequested) {
      recoveryAllowed.current = true;
      if (!resumeId) reconnectAttempts.current = 0;
      openNewTurn();
      setError("");
      setOnlineUsed(true);
      const pending = resumeId ? { id: resumeId, text } : pendingText.current?.text === text ? pendingText.current : { id: crypto.randomUUID(), text };
      notebook.submit(pending.id, text);
      pendingText.current = pending;
      setSending(true);
      try {
        if (!liveSession.current) {
          if (!p.textReady) throw new Error("Model unavailable");
          await startLive(true);
        } else if (liveStart.current) await liveStart.current;
        if (!recoveryAllowed.current || notebook.turns().at(-1)?.id !== pending.id || notebookOwner.current !== notebook) return false;
        const voice = liveSession.current;
        if (!voice) throw new Error("Conversation unavailable");
        stopSpeech();
        await voice.sendText(text, pending.id, !!resumeId);
        if (notebookOwner.current !== notebook) return false;
        if (pendingText.current === pending) pendingText.current = undefined;
        return true;
      } catch {
        if (notebookOwner.current !== notebook || !recoveryAllowed.current) return false;
        notebook.failedSend(pending.id, ["setup_required", "voice_disabled", "providers_missing", "invalid_voice_configuration"].includes(p.readinessReason));
        if (notebookOwner.current !== notebook || !activeScreen.current) return false;
        setError(t(!p.textReady && !liveSession.current
          ? p.readinessReason === "setup_required" ? "Assistance setup needed" : "Assistance not ready"
          : "Conversation send failed"));
        return false;
      } finally { if (notebookOwner.current === notebook) setSending(false); }
    }
    if (processing.current) return false;
    if (document.hidden) return false;
    processing.current = true;
    if (!fromCapture && !remote) openNewTurn();
    if (!remote) stopLive();
    setBusy(true);
    cancelCapture();
    stopSpeech();
    const my = ++token.current;
    const localUserId = crypto.randomUUID();
    if (!session.controller.hasDraft() && endedAt === undefined)
      metrics.mark("task");
    try {
      p.setMessages((rows) =>
        [
          ...rows,
          { id: localUserId, role: "user" as const, text },
        ].slice(-60),
      );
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
      if (result.ignored || my !== token.current) return false;
      setReply(result);
      const userId = localUserId;
      const answerId = crypto.randomUUID();
      if (result.draft || result.saved?.length || result.cancelledDraft) {
        localDraftMessages.current.add(userId);
        localDraftMessages.current.add(answerId);
      }
      if (!recordReceipt(result, true) && result.say)
        p.setMessages((rows) =>
          [
            ...rows,
            {
              id: answerId,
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
      return true;
    } catch {
      if (my === token.current) setError(t("Save error"));
      return false;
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
    const permitted = approved || preferences.get("micConsent." + providerName) === "on";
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
      await session.controller.online.settle();
      await session.clear();
      session.controller.cancel();
      session.controller.online.reset();
      for (const key of ["micConsent", "micConsent.sarvam", "micConsent.browser",
        "micConsent.livekit.v1", "cloudReadback", "cloudUnderstanding"])
        preferences.remove(key);
      setCloudReadback(false);
      setCloudUnderstanding(false);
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

  async function startLive(textOnly = false, audioRequested = p.audioReady && kit.canReadback()): Promise<void> {
    // Serialize upgrades, but re-evaluate the requested capabilities afterwards.
    if (liveStart.current) await liveStart.current;
    const task = connectLive(textOnly, audioRequested);
    liveStart.current = task;
    void task.finally(() => { if (liveStart.current === task) liveStart.current = null; }).catch(() => undefined);
    return task;
  }
  async function connectLive(textOnly: boolean, audioRequested: boolean) {
    if (liveSession.current) {
      const needsOutputUpgrade = audioRequested && !liveSession.current.supportsAudioOutput;
      if (textOnly && !needsOutputUpgrade) return;
      if (!textOnly && !needsOutputUpgrade && liveSession.current.supportsMicrophone) {
        await liveSession.current.setMicrophone(true);
        return;
      }
      // Text-only credentials cannot publish a microphone. Native transport
      // changes; logical history and device-owned drafts survive the transition.
      stopLive(false);
    }
    if (liveRequest.current) return;
    recoveryAllowed.current = true;
    const request = new AbortController();
    const browserVoice = textOnly ? -1 : kit.stt.findIndex(({ name }) => name === "browser");
    liveRequest.current = request;
    setLiveConsent(false);
    setLiveReady(false);
    setFallback(null);
    cancelCapture();
    stopSpeech();
    setError("");
    openNewTurn();
    setLive(true);
    try {
      const { VoiceSession } = await import("../voice/session");
      if (request.signal.aborted || document.hidden) {
        if (liveRequest.current === request) stopLive();
        return;
      }
      const append = (id: string, role: "user" | "assistant", text: string, provenance?: { turnId: string; interrupted?: boolean }) => {
        if (request.signal.aborted) return;
        const turnId = provenance?.turnId ?? (role === "user" ? id : undefined);
        if (turnId && hiddenTurns.current.has(turnId)) return;
        if (role === "assistant" && turnId && !localTurns.current.has(turnId) && notebook.turns().at(-1)?.id !== turnId) return;
        const order = notebook.turns().find(turn => turn.id === turnId)?.order;
        const message: ChatMessage = { id: role === "assistant" && turnId ? `reply:${turnId}` : id,
          role, text, turnId, order: order === undefined ? undefined : order * 2 + (role === "assistant" ? 1 : 0), interrupted: provenance?.interrupted };
        p.setMessages(rows => {
          const index = rows.findIndex(row => row.id === message.id);
          const next = [...rows]; if (index < 0) next.push(message); else next[index] = message;
          return next.sort((a, b) => (a.order ?? -1) - (b.order ?? -1)).slice(-60);
        });
      };
      const linkedNotebook = new NotebookGateway(
        session.controller,
        async (result, local) => {
          await p.refresh();
          if (request.signal.aborted || (!local && result.turnId && notebook.turns().at(-1)?.id !== result.turnId)) return;
          setReply(result);
          if (!local && !linkedNotebook.usesLocalParser()) {
            setLocalVoice(false);
            setError("");
          }
          if (local) {
            setLocalVoice(true);
            if (result.turnId) localTurns.current.add(result.turnId);
            if (result.turnId && (result.draft || result.saved?.length || result.cancelledDraft))
              localDraftMessages.current.add(result.turnId);
          }
          if (!recordReceipt(result, !!local) && local && result.say && result.turnId) {
            append(`reply:${result.turnId}`, "assistant", result.say, { turnId: result.turnId });
            if (result.draft) localDraftMessages.current.add(`reply:${result.turnId}`);
          }
          if (result.navigate) {
            p.setStatementFor(
              result.navigate.employerId,
              result.navigate.period,
            );
            p.setTab("statement");
          }
        },
        (id, text) => append(id, "user", text),
        () => { if (!request.signal.aborted) setError(t("Voice model rate limit")); },
        (local) => {
          if (request.signal.aborted) return;
          setLocalVoice(local);
          if (!local) setError("");
        },
      );
      gateway.current = linkedNotebook;
      const voice = new VoiceSession({
        notebook: (value) => linkedNotebook.handle(value),
        message: (id, role, text, provenance) => {
          if (!provenance || !localTurns.current.has(provenance.turnId)) append(id, role, text, provenance);
        },
        state: (state) => {
          if (request.signal.aborted) return;
          setEngineState(state);
          setSpeaking(state === "speaking");
          setBusy(state === "thinking" || state === "executing");
        },
        microphone: (enabled) => { if (!request.signal.aborted) setMicEnabled(enabled); },
        speechUnavailable: (stage) => {
          if (request.signal.aborted) return;
          setError(t(stage === "stt_error" ? "Speech not ready" : "Speech unavailable"));
          if (browserVoice >= 0) setFallback(browserVoice);
        },
        userStarted: () => {
          if (!request.signal.aborted) { notebook.beginInput(); openNewTurn(); }
        },
        ended: () => {
          linkedNotebook.close();
          if (liveRequest.current === request) {
            setLive(false);
            setLiveReady(false);
            setMicEnabled(false);
            setEngineState("error");
            setError("");
            setReconnectAt(linkedNotebook.usesLocalParser() ? undefined : Date.now() + 2000);
            if (browserVoice >= 0) setFallback(browserVoice);
            if (session.controller.hasDraft()) setOfflineMode(true);
            else setReply(session.controller.online.currentReply() ?? null);
            setBusy(false);
            setSpeaking(false);
            liveSession.current = null;
            liveRequest.current = null;
          }
        },
      });
      liveSession.current = voice;
      setOnlineUsed(true);
      voice.allowCapture(activeScreen.current && !document.hidden);
      await voice.start(lang, textOnly, audioRequested);
      if (request.signal.aborted) voice.close();
      else { voice.allowCapture(activeScreen.current && !document.hidden); setLiveReady(true); setReconnectAt(undefined); }
    } catch {
      const canceled = request.signal.aborted;
      if (liveRequest.current === request) stopLive(false);
      if (!canceled) {
        setLive(false);
        setError(t("Live voice failed"));
        if (browserVoice >= 0) setFallback(browserVoice);
      }
    }
  }

  useEffect(() => {
    if (p.settings) {
      cancelCapture();
      setError("");
      void liveSession.current?.setMicrophone(false).catch(() => undefined);
      stopSpeech();
      interpretation.current?.abort();
    }
  }, [p.settings]);

  useEffect(() => {
    const wake = () => setRecoveryWake(value => value + 1);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => { window.removeEventListener("online", wake); document.removeEventListener("visibilitychange", wake); };
  }, []);
  useEffect(() => {
    if (!live || !busy || localVoice) return;
    const owner = notebook;
    const request = owner.turns().at(-1);
    const timer = setTimeout(() => {
      if (!request || notebookOwner.current !== owner || owner.turns().at(-1)?.id !== request.id) return;
      // Interrupt a stalled native generation before admitting any continuation.
      // Accepted writes still settle through the notebook's serialized ledger.
      void liveSession.current?.interrupt().then(() => {
        if (notebookOwner.current !== owner || owner.turns().at(-1)?.id !== request.id) return;
        owner.failedSend(request.id); setBusy(false);
      }).catch(() => {
        if (notebookOwner.current === owner && owner.turns().at(-1)?.id === request.id) {
          owner.failedSend(request.id); setBusy(false);
        }
      });
    }, 90000);
    return () => clearTimeout(timer);
  }, [live, busy, localVoice, notebook, currentRequestId]);
  useEffect(() => {
    if (!onlineUsed || offlineMode || localVoice || !p.active || p.settings || document.hidden || !navigator.onLine ||
        !recoveryAllowed.current || sending || busy || speaking || stage !== "idle") return;
    const owner = notebook;
    if (automatic) {
      const timer = setTimeout(() => {
        if (notebookOwner.current !== owner || !recoveryAllowed.current || !activeScreen.current || document.hidden || !navigator.onLine) return;
        if (!owner.claimRecovery(automatic.id)) return;
        setError("");
        void process(automatic.text, undefined, undefined, false, automatic.id);
      }, Math.max(0, automatic.retryAt! - Date.now()));
      return () => clearTimeout(timer);
    }
    if (!live && reconnectAt && reconnectAttempts.current < 2) {
      const timer = setTimeout(() => {
        if (notebookOwner.current !== owner || !recoveryAllowed.current || !activeScreen.current || document.hidden) return;
        reconnectAttempts.current++;
        setReconnectAt(undefined);
        // Restore output/context only. Recovery never publishes the microphone.
        void startLive(true);
      }, Math.max(0, reconnectAt - Date.now()));
      return () => clearTimeout(timer);
    }
  }, [notebook, onlineUsed, offlineMode, localVoice, p.active, p.settings, automatic?.id, automatic?.retryAt,
      automatic?.recoveryAttempts, reconnectAt, recoveryWake, sending, busy, speaking, stage, live]);

  const d: DraftView | undefined = reply?.draft?.status === "saved" ? undefined : reply?.draft;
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

  const captureStatus =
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
                  ? micEnabled ? labels.listening : t("Ready")
                  : t("Waiting")
                : labels.tap;
  const captureActive = stage !== "idle";
  const handleVoiceAction = () => {
    openNewTurn();
    if (engineState === "reconnecting") { stopLive(); return; }
    if (liveRequest.current && !liveReady) { stopLive(); return; }
    if (liveSession.current?.microphoneEnabled) {
      void liveSession.current.setMicrophone(false).catch(() => setError(t("Mic error")));
      return;
    }
    if (stage === "transcribing" || stage === "permission") { cancelCapture(); return; }
    if (liveSession.current?.supportsMicrophone || (!offlineMode && !localVoice && p.speechReady)) {
      const approved = preferences.get("micConsent.livekit.v1") === "on";
      if (approved) void startLive(false).catch(() => setError(t("Live voice failed")));
      else setLiveConsent(true);
    } else if (!offlineMode && !localVoice && cloudUnderstandingAllowed()) {
      setError(t("Speech not ready"));
      const browserVoice = kit.stt.findIndex(provider => provider.name === "browser");
      if (browserVoice >= 0) setFallback(browserVoice);
    } else void listen();
  };
  async function submitTyped() {
    const text = typed.trim();
    if (!text || sending) return;
    openNewTurn();
    const accepted = await process(text);
    if (accepted) setTyped(current => current.trim() === text ? "" : current);
  }
  function updateTyped(value: string) {
    setTyped(value);
    if (online) {
      if (value.trim()) notebook.beginInput("text");
      else notebook.endInput();
    }
  }
  async function draftAction(save: boolean) {
    if (!onlineUsed || offlineMode || localVoice) { await process(save ? "yes" : "cancel"); return; }
    const draft = reply?.draft;
    if (!draft?.id || financialAction.current) return;
    financialAction.current = true;
    setSending(true);
    // Explicit UI authorization has the same revision/ledger checks as spoken approval.
    try {
      const receiptVoice = liveSession.current;
      const interrupted = receiptVoice?.interrupt().catch(() => undefined);
      // Invalidation of in-flight tools must not mint a new review. Saving uses
      // the actual offered review captured before this button was pressed.
      const result = save ? await session.controller.online.confirmFromUI(draft.id, draft.version)
        : await session.controller.online.cancelFromUI(draft.id, draft.version);
      if (notebookOwner.current !== notebook) return;
      setReply(result); await p.refresh();
      if (!recordReceipt(result, false) && result.say) {
        const order = notebook.turns().find(turn => turn.id === result.turnId)?.order;
        const message: ChatMessage = { id: `receipt:${draft.id}`, role: "assistant", text: result.say,
          turnId: result.turnId, order: order === undefined ? undefined : order * 2 + 1 };
        p.setMessages(rows => [...rows.filter(row => row.id !== message.id), message]
          .sort((a, b) => (a.order ?? -1) - (b.order ?? -1)).slice(-60));
      }
      if (result.say && kit.canReadback() && liveSession.current?.supportsAudioOutput) {
        void Promise.resolve(interrupted).then(() => {
          if (notebookOwner.current === notebook && activeScreen.current && !document.hidden &&
              liveSession.current === receiptVoice && !notebook.actions().pending &&
              notebook.turns().at(-1)?.id === result.turnId) void speak(result.say);
        });
      }
    } catch { if (notebookOwner.current === notebook) { setError(t("Review again")); await p.refresh(); } }
    finally { if (notebookOwner.current === notebook) { financialAction.current = false; setSending(false); } }
  }
  async function recoverRequest() {
    if (!recovery || sending) return;
    if (recovery.kind !== "reconcile") {
      await process(recovery.request.text, undefined, undefined, false, recovery.request.id);
      return;
    }
    setSending(true);
    try { await notebook.context(); await p.refresh(); setError(""); }
    catch { setError(t("Save error")); }
    finally { setSending(false); }
  }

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
  const inputDisabled = sending || (busy && !live);
  const online = onlineUsed && !offlineMode && !localVoice;
  const draftActions = online ? notebook.actions() : {
    canSave: reply?.phase === "CONFIRMING" && !!reply.localReviewId,
    canCancel: reply?.phase === "CONFIRMING", canReview: false, pending: busy,
  };
  const lastRequest = notebook.turns().at(-1);
  const unavailable = lastRequest?.failure === "permanent" || (!!lastRequest?.retryAt && (lastRequest.recoveryAttempts ?? 0) >= 2);
  const awaitingReview = d?.status === "review" && !!reply?.review &&
    ["prepared", "awaiting_authorization"].includes(reply.review.status) && !reply.review.canRespond;
  const displayState = reconnectAt || (live && engineState === "reconnecting") ? "reconnecting"
    : live && !liveReady ? "connecting" : automatic ? "waiting" : error || unavailable ? "error"
    : d?.status === "saving" ? "saving" : speaking ? "speaking" : awaitingReview ? "awaiting"
    : live && engineState === "interrupted" ? "interrupted" : busy ? "thinking"
    : captureActive || micEnabled ? "listening" : lastRequest?.status === "completed" && !!reply?.saved?.length ? "saved" : "ready";
  const stateLabel = { waiting: "Waiting", error: "Voice unavailable", reconnecting: "Reconnecting", interrupted: "Interrupted",
    speaking: "Speaking", thinking: "Thinking", connecting: "Connecting", listening: "Listening", ready: "Ready",
    awaiting: "Awaiting authorization", saving: "Saving entry", saved: "Saved" } as const;
  const status = ["connecting", "reconnecting", "error"].includes(displayState) ? t(stateLabel[displayState]) : captureStatus;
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
              label={t("To collect")}
              value={formatINR(owed.total)}
              tone="pending"
              balance
              icon={<Wallet size={19} />}
            />
            <SummaryCard
              label={t("Total earned")}
              value={formatINR(totals.earnedPaise)}
              icon={<BriefcaseBusiness size={17} />}
            />
            <SummaryCard
              label={t("Received so far")}
              value={formatINR(received)}
              tone="received"
              icon={<ArrowDownLeft size={18} />}
            />
          </div>
          <div
            className={`voice-panel ${expanded ? "expanded" : "collapsed"}`}
            data-voice-state={displayState}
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
                    {displayState === "ready" && !live && (offlineMode || (!cloudUnderstanding && !p.speechReady))
                      ? t("On-device mode")
                      : t(stateLabel[displayState])}
                  </StatusBadge>
                </span>
              </div>
              <button
                type="button"
                className={`voice-orbit ${captureActive || speaking || micEnabled ? "is-active" : ""}`}
                aria-label={micEnabled && displayState !== "reconnecting" ? t("Mute microphone") : status}
                aria-describedby="voice-state"
                aria-pressed={captureActive || micEnabled}
                disabled={busy && !speaking && !live && !captureActive}
                onClick={handleVoiceAction}
              >
                {captureActive || micEnabled ? (
                  <Square aria-hidden="true" size={18} />
                ) : (
                  <Mic aria-hidden="true" size={21} />
                )}
                <span>{micEnabled && displayState !== "reconnecting" ? t("Mute microphone") : status}</span>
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
              onScroll={onConversationScroll}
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
                <div key={message.id} data-message-id={message.id} className={`chat-line ${message.role}`}>
                  {message.interrupted && <small>{t("Interrupted")}</small>}
                  <span className="chat-author">
                    {message.role === "user" ? t("You") : "Sakshi"}
                  </span>
                  <p>{message.text}</p>
                </div>
              ))}
              {displayState === "thinking" && (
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
                <div ref={reviewCard} data-message-id={`draft:${d.id ?? "offline"}`} className="review-card">
                  <div className="review-heading">
                    <strong>{t(d.status === "saved" ? "Saved" : d.operation === "reversal" ? "Reversal" : d.operation === "correction" ? "Correction" : "Review entry")}</strong>
                    <StatusBadge tone={d.status === "saved" ? "received" : "pending"}>{t(d.status === "saved" ? "Saved" : d.status === "saving" ? "Saving entry" : d.status === "uncertain" ? "Outcome uncertain" : awaitingReview ? "Awaiting authorization" : draftActions.pending ? "Thinking" : draftActions.canSave ? "Awaiting authorization" : reply?.missing?.length ? "Incomplete entry" : "Review required")}</StatusBadge>
                  </div>
                  <h2 data-review-fact="employer" className="text-xl font-bold">
                    {d.employerName ?? t("Employer")}
                  </h2>
                  {d.original && <div className="original-entry" data-review-fact="original">
                    <p>{t("Original transaction")}: {t(d.original.type === "PAYMENT_RECEIVED" ? "Received" : "Earned")}</p>
                    <p>{d.original.employerName} · {d.original.date} · <b>{formatINR(d.original.amountPaise)}</b></p>
                    <small>{d.original.id}</small>
                  </div>}
                  {d.unclassifiedPaise !== undefined && <p data-review-fact="amount">
                    {t("Amount")}: <strong>{formatINR(d.unclassifiedPaise)}</strong>
                  </p>}
                  {d.earnedPaise !== undefined && (
                    <p data-review-fact="earned">
                      {t("Earned")}: <b>{formatINR(d.earnedPaise)}</b>{" "}
                      {d.work ? workLabel(lang, d.work) : ""}
                    </p>
                  )}
                  {d.paidPaise !== undefined && (
                    <p data-review-fact="received">
                      {t("Received")}: <b>{formatINR(d.paidPaise)}</b>
                    </p>
                  )}
                  <p data-review-fact="date">
                    {d.earnedPaise !== undefined && d.paidPaise !== undefined && (d.earnedDate ?? d.date) !== (d.receivedDate ?? d.date)
                      ? `${t("Earned")}: ${d.earnedDate ?? d.date}; ${t("Received")}: ${d.receivedDate ?? d.date}`
                      : `${t("Date")}: ${d.date}`}
                  </p>
                  {d.status !== "saved" && <p className="review-hint">{t("Change hint")}</p>}
                  {(d.status === "review" || d.status === "saving" || draftActions.canSave || draftActions.canCancel || draftActions.canReview) && <div className="review-actions mt-4 grid grid-cols-2 gap-3">
                    {draftActions.canReview && d.id && (
                      <button type="button" className="primary-button" disabled={inputDisabled}
                        onClick={() => void notebook.reviewFromUI(d.id!, d.version).catch(() => setError(t("Review again")))}>{t("Review entry")}</button>
                    )}
                    {draftActions.canSave && (
                      <button
                        disabled={inputDisabled || d.status === "saved" || d.status === "cancelled" || d.status === "saving" || d.status === "uncertain"}
                        onClick={() => void draftAction(true)}
                        className="primary-button"
                      >
                        {labels.save}
                      </button>
                    )}
                    {draftActions.canCancel && <button
                      disabled={inputDisabled || d.status === "saved" || d.status === "cancelled" || d.status === "saving" || d.status === "uncertain"}
                      onClick={() => void draftAction(false)}
                      className="secondary-button"
                    >
                      {labels.cancel}
                    </button>}
                  </div>}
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
            {recovery && !automatic && <div className="request-recovery" role="status">
              <p>{t(recovery.kind === "reconcile" ? "Outcome uncertain" : "Unfinished request")}</p>
              <p>{recovery.request.text}</p>
              <button type="button" className="text-link" disabled={sending}
                onClick={() => void recoverRequest()}>{t(recovery.kind === "reconcile" ? "Check saved entry" : recovery.kind === "retry" ? "Retry" : "Continue request")}</button>
            </div>}
            {error && (
              <p role="alert" className="error-note">
                {error}
              </p>
            )}
            {fallback !== null && stage === "idle" && (
              <button
                className="text-link"
                onClick={() => {
                  stopLive();
                  setOfflineMode(true);
                  setConsent(fallback);
                }}
              >
                {t("Try browser voice")}
              </button>
            )}
            {(live || localVoice || (cloudUnderstanding && (offlineMode || !p.textReady || !!error))) && <div className="conversation-controls">
              {live && <span className="live-status" role="status">{t(displayState === "connecting" || displayState === "reconnecting" || displayState === "error" ? stateLabel[displayState] : !micEnabled && liveSession.current?.supportsMicrophone ? "Mic paused" : localVoice ? "Local voice mode" : engineState === "interrupted" ? "Interrupted" : "Conversation connected")}</span>}
              {live && speaking && <button type="button" className="text-link" onClick={() => { void liveSession.current?.interrupt().catch(() => setError(t("Live voice failed"))); }}>{t("Stop reply")}</button>}
              {live && liveReady && <button type="button" className="text-link" onClick={() => stopLive()}>{t("End voice conversation")}</button>}
              {cloudUnderstanding && !automatic && !reconnectAt && (offlineMode || (!live && (!p.textReady || !!error))) && <button type="button" className="text-link" onClick={() => { stopLive(); setOfflineMode(!offlineMode); setReply(offlineMode ? session.controller.online.currentReply() ?? null : session.controller.reviewCurrent()); setError(""); }}>{t(offlineMode ? "Use model assistance" : "Use offline compatibility")}</button>}
            </div>}
            {p.messages.length > 0 && <button type="button" className="text-link" disabled={busy || sending}
              onClick={clearChat}>{t("Clear chat")}</button>}
            <form
              className="chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (!inputDisabled) void submitTyped();
              }}
            >
              <label className="sr-only" htmlFor="typed-command">
                {t("Type command")}
              </label>
              <input
                id="typed-command"
                ref={typedInput}
                value={typed}
                maxLength={4000}
                onChange={(e) => updateTyped(e.target.value)}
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
            {p.mode === "practice" && (
              <div className="practice-tools">
                <details className="practice-examples">
                  <summary><Lightbulb aria-hidden="true" size={18} />{t("Try an example")}<ChevronDown aria-hidden="true" size={17} /></summary>
                  <p>{t("Practice fills your message")}</p>
                  <div className="example-actions">
                    {PRACTICE.map(({ id, label, text }) => {
                      const Icon = exampleIcon[id];
                      return <button key={id} type="button" disabled={inputDisabled}
                        onClick={() => {
                          updateTyped(text[lang]);
                          typedInput.current?.focus();
                        }}>
                        <Icon aria-hidden="true" size={18} />{t(label)}
                      </button>;
                    })}
                  </div>
                </details>
                {!p.guest && <button type="button" className="text-link" onClick={() => p.setMode("real")}>
                  {t("Exit practice")}
                </button>}
              </div>
            )}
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
                        <time dateTime={row.effectiveDate}>{row.effectiveDate}</time> ·{" "}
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
            <span className="settings-name-label"><UserRound size={18} aria-hidden="true" /> {t("Your name")}</span>
            <input
              ref={nameRef}
              defaultValue={p.workerName}
              autoComplete="name"
              maxLength={100}
              onChange={(e) => p.setWorkerName(e.target.value.trim())}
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
                const enabled = e.target.checked;
                if (liveSession.current) {
                  if (enabled && !liveSession.current.supportsAudioOutput) {
                    if (p.audioReady) void startLive(true, true).catch(() => setError(t("Speech unavailable")));
                    else setError(t("Speech not ready"));
                  } else void liveSession.current.setOutput(enabled).catch(() => setError(t("Speech unavailable")));
                }
                preferences.set("cloudReadback", enabled ? "on" : "off");
                setCloudReadback(kit.canReadback());
              }}
            />
          </label>
          {(p.textReady || cloudUnderstanding) && (
            <label className="preference-switch">
              <span>
                {t("Help understand my words")}
                <small>{t("Word help privacy")}</small>
              </span>
              <input
                type="checkbox"
                checked={cloudUnderstanding}
                disabled={!p.textReady && !cloudUnderstanding}
                onChange={(e) => {
                  interpretation.current?.abort();
                  stopLive();
                  preferences.set("cloudUnderstanding", e.target.checked ? "on" : "off");
                  setCloudUnderstanding(cloudUnderstandingAllowed());
                }}
              />
            </label>
          )}
          {!p.guest && <div className="settings-row">
            <span>{t("Try with sample records")}</span>
            <button
              className="text-link"
              disabled={busy}
              onClick={() => {
                p.setMode(p.mode === "real" ? "practice" : "real");
              }}
            >
              {t(p.mode === "real" ? "Try practice" : "Exit practice")}
            </button>
          </div>}
          {p.mode === "real" && (
            <button
              className="danger-link"
              disabled={busy}
              onClick={() => void deleteAll()}
            >
              {t("Delete all")}
            </button>
          )}
          {error && <p className="error-note" role="alert">{error}</p>}
        </div>
      )}
      {consent !== null && (
        <VoiceConsent
          lang={lang}
          cloud={kit.stt[consent]?.name === "sarvam"}
          close={() => setConsent(null)}
          allow={() => {
            preferences.set("micConsent." + kit.stt[consent]?.name, "on");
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
            preferences.set("micConsent.livekit.v1", "on");
            preferences.set("cloudUnderstanding", "on");
            setCloudUnderstanding(true);
            void startLive().catch(() => setError(t("Live voice failed")));
          }}
        />
      )}
    </section>
  );
}

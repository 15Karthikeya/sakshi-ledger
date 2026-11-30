import {
  Mic,
  NotebookTabs,
  FileText,
  Settings,
  BookOpen,
  LoaderCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Employer, Lang, Transaction } from "../domain/types";
import { createSession, type Mode } from "./session";
import { createVoiceKit } from "./voice";
import { VoiceMetricsCollector } from "../voice/metrics";
import Speak, { type ChatMessage } from "./Speak";
import Ledger from "./Ledger";
import Statement from "./Statement";
import { ui } from "../i18n/ui";
import { fetchBounded } from "../voice/http";
import { LANGS, workspacePreferences, type Workspace } from "./preferences";

export type Tab = "speak" | "ledger" | "statement" | "settings";

export default function App({
  workspace, lang, setLang, onExit, exiting, exitError, demoAccount,
}: {
  workspace: Workspace;
  lang: Lang;
  setLang: (lang: Lang) => void;
  onExit: () => void;
  exiting: boolean;
  exitError: boolean;
  demoAccount: boolean;
}) {
  const [tab, setTab] = useState<Tab>("speak");
  const mainRef = useRef<HTMLElement>(null);
  const previousTab = useRef(tab);
  useEffect(() => mainRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (previousTab.current === tab) return;
    previousTab.current = tab;
    mainRef.current?.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [tab]);
  const guest = workspace.kind === "guest";
  const preferences = useMemo(() => workspacePreferences(workspace), [workspace]);
  const [ledgerTransaction, setLedgerTransaction] = useState<string>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mode, setMode] = useState<Mode>(guest ? "practice" : "real");
  const [workerName, setWorkerName] = useState(
    () => preferences.get("name") || "",
  );
  const [online, setOnline] = useState(navigator.onLine);
  const t = ui(lang);
  const [readiness, setReadiness] = useState({ text: false, speech: false, audio: false, reason: "" });
  const [records, setRecords] = useState<{
    session: ReturnType<typeof createSession>;
    employers: Employer[];
    txs: Transaction[];
  }>();
  const [storageError, setStorageError] = useState(false);
  const [statementPeriod, setStatementPeriod] = useState<{
    from?: string;
    to?: string;
  }>();
  const [statementFor, setStatementFor] = useState<string | undefined>();
  const langRef = useRef(lang);
  langRef.current = lang;

  const session = useMemo(
    () => createSession(mode, () => langRef.current, workspace),
    [mode, workspace],
  );
  useEffect(() => setMessages([]), [session]);
  const currentSession = useRef(session),
    refreshId = useRef(0);
  currentSession.current = session;
  // Discovery must never recreate playback and tear down an active conversation.
  const readinessRef = useRef(readiness);
  readinessRef.current = readiness;
  const kit = useMemo(() => createVoiceKit(
    () => readinessRef.current.audio,
    () => preferences.get("cloudReadback") === "on",
  ), [preferences]);
  const metrics = useMemo(() => new VoiceMetricsCollector(), []);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      await session.ready;
      const [employers, txs] = await Promise.all([
        session.ledger.employers(),
        session.ledger.transactions(),
      ]);
      if (currentSession.current !== session || id !== refreshId.current)
        return;
      setRecords({ session, employers, txs });
      setStorageError(false);
    } catch {
      if (currentSession.current === session && id === refreshId.current)
        setStorageError(true);
    }
  }, [session]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    const check = () => {
      setOnline(navigator.onLine);
      if (checking) return;
      checking = true;
      void fetchBounded("/api/health", {
        signal: controller.signal,
        timeoutMs: 3000,
      })
        .then((r) => r.json())
        .then((j) => {
          if (!controller.signal.aborted) {
            setReadiness({ text: !!j.voice?.textReady, speech: !!j.voice?.speechReady,
              audio: !!j.voice?.textReady && !!j.voice?.providersConfigured?.tts,
              reason: typeof j.voice?.reason === "string" ? j.voice.reason : "" });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setReadiness({ text: false, speech: false, audio: false, reason: "backend_unreachable" });
        })
        .finally(() => {
          checking = false;
        });
    };
    const offline = () => setOnline(false);
    check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("offline", offline);
    // Availability can change after the frontend opens, while internal services
    // register or reconnect. Poll only our local API, never inference providers.
    const timer = setInterval(() => {
      if (!document.hidden) check();
    }, 3000);
    return () => {
      clearInterval(timer);
      controller.abort();
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", offline);
    };
  }, []);
  useEffect(() => {
    if (!session.revision) return;
    const update = () => {
      if (!document.hidden) void refresh();
    };
    const recordsChanged = (e: Event) => {
      if ((e as CustomEvent<string>).detail === session.revision) update();
    };
    const storage = (e: StorageEvent) => {
      if (e.key === session.revision) update();
    };
    window.addEventListener("sakshi:records", recordsChanged);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", update);
    const timer = setInterval(update, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("sakshi:records", recordsChanged);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", update);
    };
  }, [refresh, session.revision]);

  const active = records?.session === session ? records : undefined;
  const shared = {
    session,
    lang,
    employers: active?.employers ?? [],
    txs: active?.txs ?? [],
    refresh,
    kit,
    metrics,
    workerName: workerName || (guest ? t("Guest") : ""),
  };
  const tabs: [Tab, string][] =
    lang === "te-IN"
      ? [
          ["speak", "మాట్లాడండి"],
          ["ledger", "లెక్కలు"],
          ["statement", "వివరాలు"],
        ]
      : lang === "hi-IN"
        ? [
            ["speak", "बोलें"],
            ["ledger", "हिसाब"],
            ["statement", "विवरण"],
          ]
        : [
            ["speak", "Speak"],
            ["ledger", "Ledger"],
            ["statement", "Statement"],
          ];

  return (
    <div
      data-screen={tab}
      className="app-shell mx-auto flex h-full flex-col bg-paper"
    >
      <a className="skip-link no-print" href="#main-content">
        {t("Skip to content")}
      </a>
      <header className="no-print flex items-center justify-between px-5 pt-4">
        <h1 className="brand text-xl font-bold text-brand-700">
          <span className="brand-mark" aria-hidden="true">
            <BookOpen size={21} strokeWidth={1.7} />
          </span>
          <span className="brand-copy">
            Sakshi<small>{t("Voice wage notebook")}</small>
          </span>
        </h1>
        <button
          className="account-button"
          aria-label={t("Settings")}
          aria-current={tab === "settings" ? "page" : undefined}
          onClick={() => setTab(tab === "settings" ? "speak" : "settings")}
        >
          <Settings aria-hidden="true" size={20} strokeWidth={1.7} />
          <span>{t("Settings")}</span>
        </button>
      </header>
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-y-auto px-5 pb-6"
      >
        {guest && (
          <div className="guest-notice no-print">
            <p>{t("Guest sample notice")}</p>
            <button type="button" className="text-link" onClick={onExit}>
              {t("Go to sign in")}
            </button>
          </div>
        )}
        {demoAccount && <p className="guest-notice no-print">{t("Demo account notice")}</p>}
        {mode === "practice" && !guest && (
          <div className="no-print mx-5 mt-2 rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white">
            {t("Practice notice")}
          </div>
        )}
        {!online && (
          <p role="status" className="notice mt-4">
            {t("Offline notice")}
          </p>
        )}
        {storageError ? (
          <div role="alert" className="error-note mt-4">
            <p>{t("Storage error")}</p>
            <button
              className="secondary-button mt-3 w-full"
              onClick={() => void refresh()}
            >
              {t("Retry")}
            </button>
            {!guest && <button
              className="mt-2 w-full underline"
              onClick={() => setMode("practice")}
            >
              {t("Try practice")}
            </button>}
          </div>
        ) : !active ? (
          <p role="status" className="loading-state">
            <LoaderCircle aria-hidden="true" size={22} />
            {t("Loading records")}
          </p>
        ) : (
          <>
            {tab === "settings" && (
              <div className="page-heading">
                <h2>{t("Settings")}</h2>
                <label className="field-label">
                  {t("Language")}
                  <select
                    aria-label={t("Language")}
                    value={lang}
                    onChange={(e) => setLang(e.target.value as Lang)}
                    className="min-h-[56px] rounded-lg border border-brand-700/30 bg-white px-3 text-base"
                  >
                    {LANGS.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={exiting}
                  onClick={onExit}
                >
                  {t(workspace.kind === "account" ? "Sign out" : "Back to welcome")}
                </button>
                {exitError && <p role="alert">{t("Sign out error")}</p>}
              </div>
            )}
            <div hidden={tab !== "speak" && tab !== "settings"}>
              <Speak
                {...shared}
                active={tab === "speak"}
                settings={tab === "settings"}
                messages={messages}
                setMessages={setMessages}
                openTransaction={(id) => {
                  setLedgerTransaction(id);
                  setTab("ledger");
                }}
                mode={mode}
                guest={guest}
                preferences={preferences}
                setMode={setMode}
                setTab={(next) => {
                  if (next === "ledger") setLedgerTransaction(undefined);
                  setTab(next);
                }}
                setStatementFor={(id, period) => {
                  setStatementFor(id);
                  setStatementPeriod(period);
                }}
                textReady={readiness.text}
                speechReady={readiness.speech}
                audioReady={readiness.audio}
                readinessReason={readiness.reason}
                setWorkerName={(n) => {
                  setWorkerName(n);
                  preferences.set("name", n);
                }}
              />
            </div>
            {tab === "ledger" && (
              <Ledger {...shared} initialTransaction={ledgerTransaction} />
            )}
            {tab === "statement" && (
              <Statement
                {...shared}
                initialEmployer={statementFor}
                initialPeriod={statementPeriod}
                guest={guest}
              />
            )}
          </>
        )}
      </main>
      <nav
        aria-label={t("Main navigation")}
        className="no-print grid grid-cols-3 border-t border-brand-700/20 bg-white pb-[env(safe-area-inset-bottom)]"
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            onClick={() => {
              if (id === "ledger") setLedgerTransaction(undefined);
              setTab(id);
            }}
            aria-current={tab === id ? "page" : undefined}
            className={`text-base font-semibold ${tab === id ? "text-brand-700 border-t-4 border-brand-700" : "text-ink/60 border-t-4 border-transparent"}`}
          >
            {id === "speak" ? (
              <Mic aria-hidden="true" size={21} />
            ) : id === "ledger" ? (
              <NotebookTabs aria-hidden="true" size={21} />
            ) : (
              <FileText aria-hidden="true" size={21} />
            )}
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

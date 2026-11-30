import {
  ArrowLeft,
  ChevronDown,
  CircleHelp,
  Globe,
  House,
  Info,
  LogOut,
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

export type Tab = "speak" | "ledger" | "statement";

export default function App({
  workspace, lang, setLang, onExit, exiting, exitError, demoAccount, settingsOpen, toggleSettings,
}: {
  workspace: Workspace;
  lang: Lang;
  setLang: (lang: Lang) => void;
  onExit: () => void;
  exiting: boolean;
  exitError: boolean;
  demoAccount: boolean;
  settingsOpen: boolean;
  toggleSettings: () => void;
}) {
  const [tab, setTab] = useState<Tab>(() => {
    const saved = history.state?.sakshiTab;
    return saved === "ledger" || saved === "statement" ? saved : "speak";
  });
  const screen = settingsOpen ? "settings" : tab;
  const mainRef = useRef<HTMLElement>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const settingsTitle = useRef<HTMLHeadingElement>(null);
  const previousScreen = useRef<typeof screen>();
  const tabScroll = useRef({ tab, top: 0 });
  useEffect(() => {
    if (settingsOpen || history.state?.sakshiTab === tab) return;
    history.replaceState({ ...history.state, sakshiTab: tab }, "");
  }, [tab, settingsOpen]);
  useEffect(() => {
    const previous = previousScreen.current;
    if (previous === screen) return;
    previousScreen.current = screen;
    const returning = previous === "settings";
    mainRef.current?.scrollTo(0, returning && tabScroll.current.tab === tab ? tabScroll.current.top : 0);
    const focus = settingsOpen ? settingsTitle.current : returning ? gearRef.current : mainRef.current;
    focus?.focus({ preventScroll: true });
  }, [screen, settingsOpen, tab]);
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
  const tabs = [
    { id: "speak", label: t("Home"), icon: House },
    { id: "ledger", label: t("Ledger"), icon: NotebookTabs },
    { id: "statement", label: t("Statement"), icon: FileText },
  ] as const;
  const backLabel = t(tab === "ledger" ? "Back to Ledger" : tab === "statement" ? "Back to Statement" : "Back to Home");

  return (
    <div
      data-screen={screen}
      className="app-shell flex flex-col"
    >
      <a className="skip-link no-print" href="#main-content">
        {t("Skip to content")}
      </a>
      <header className="no-print app-header">
        {settingsOpen ? (
          <div className="settings-header">
            <button className="icon-button settings-back" type="button" onClick={toggleSettings} aria-label={t("Back")}>
              <ArrowLeft aria-hidden="true" size={22} />
            </button>
            <h1 ref={settingsTitle} tabIndex={-1}>{t("Settings")}</h1>
          </div>
        ) : <h1 className="brand">
          <span className="brand-mark" aria-hidden="true">
            <BookOpen size={21} strokeWidth={1.7} />
          </span>
          <span className="brand-copy">
            Sakshi<small>{t("Voice wage notebook")}</small>
          </span>
        </h1>}
        <button
          ref={gearRef}
          type="button"
          className="account-button"
          aria-label={t("Settings")}
          aria-expanded={settingsOpen}
          aria-controls={settingsOpen ? "main-content" : undefined}
          onClick={toggleSettings}
        >
          <Settings aria-hidden="true" size={20} strokeWidth={1.7} />
          <span>{t("Settings")}</span>
        </button>
      </header>
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className="min-h-0 flex-1"
        onScroll={(event) => {
          if (!settingsOpen) tabScroll.current = { tab, top: event.currentTarget.scrollTop };
        }}
      >
        {settingsOpen && (
          <div className="settings-intro">
            <button type="button" className="secondary-button settings-return" onClick={toggleSettings}>
              <ArrowLeft size={18} aria-hidden="true" /> {backLabel}
            </button>
            <label className="settings-language">
              <span><Globe size={19} aria-hidden="true" />{t("Language")}</span>
              <select aria-label={t("Language")} value={lang} onChange={(event) => setLang(event.target.value as Lang)}>
                {LANGS.map(({ id, label }) => <option key={id} value={id} lang={id}>{label}</option>)}
              </select>
            </label>
          </div>
        )}
        {guest && !settingsOpen && (
          <div className="guest-notice no-print">
            <Info size={18} aria-hidden="true" />
            <p>{t("Guest sample notice")}</p>
            <button type="button" className="text-link" onClick={onExit}>
              {t("Go to sign in")}
            </button>
          </div>
        )}
        {demoAccount && !settingsOpen && <p className="guest-notice no-print">{t("Demo account notice")}</p>}
        {mode === "practice" && !guest && !settingsOpen && (
          <p className="guest-notice no-print">{t("Practice notice")}</p>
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
            <div hidden={tab !== "speak" && !settingsOpen}>
              <Speak
                {...shared}
                active={tab === "speak" && !settingsOpen}
                settings={settingsOpen}
                messages={messages}
                setMessages={setMessages}
                openTransaction={(id) => {
                  setLedgerTransaction(id);
                  setTab("ledger");
                }}
                mode={mode}
                guest={guest}
                preferences={preferences}
                setMode={(next) => {
                  setMode(next);
                  if (settingsOpen) {
                    setTab("speak");
                    toggleSettings();
                  }
                }}
                setTab={(next) => {
                  if (settingsOpen) return;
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
              <div hidden={settingsOpen}><Ledger {...shared} initialTransaction={ledgerTransaction}
                onStatement={(id, period) => {
                  setStatementFor(id);
                  setStatementPeriod(period);
                  setTab("statement");
                }}
              /></div>
            )}
            {tab === "statement" && (
              <div hidden={settingsOpen}><Statement
                {...shared}
                initialEmployer={statementFor}
                initialPeriod={statementPeriod}
                guest={guest}
              /></div>
            )}
          </>
        )}
        {settingsOpen && (
          <div className="settings-support">
            <div className="settings-links">
              <details>
                <summary><CircleHelp size={19} aria-hidden="true" /><span>{t("Help and support")}</span><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>{t("Notebook help")}</p>
              </details>
              <details>
                <summary><Info size={19} aria-hidden="true" /><span>{t("About Sakshi")}</span><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>{t("Local records")}</p>
              </details>
            </div>
            {exitError && <p className="error-note" role="alert">{t("Sign out error")}</p>}
            <button type="button" className="secondary-button settings-exit" disabled={exiting} onClick={onExit}>
              <LogOut size={18} aria-hidden="true" /> {t(workspace.kind === "account" ? "Sign out" : "Back to welcome")}
            </button>
          </div>
        )}
      </main>
      {!settingsOpen && <nav
        aria-label={t("Main navigation")}
        className="no-print grid grid-cols-3"
      >
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              if (id === "ledger") setLedgerTransaction(undefined);
              setTab(id);
            }}
            aria-current={tab === id ? "page" : undefined}
          >
            <Icon aria-hidden="true" size={21} />
            {label}
          </button>
        ))}
      </nav>}
    </div>
  );
}

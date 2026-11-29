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

function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Preferences are optional; records use IndexedDB. */
  }
}

export type Tab = "speak" | "ledger" | "statement" | "settings";
const LANGS: { id: Lang; label: string }[] = [
  { id: "te-IN", label: "తెలుగు" },
  { id: "hi-IN", label: "हिन्दी" },
  { id: "en-IN", label: "English" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("speak");
  const mainRef = useRef<HTMLElement>(null);
  const previousTab = useRef(tab);
  useEffect(() => {
    if (previousTab.current === tab) return;
    previousTab.current = tab;
    mainRef.current?.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [tab]);
  const [lang, setLang] = useState<Lang>(
    () => LANGS.find((l) => l.id === preference("sakshi.lang"))?.id ?? "te-IN",
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mode, setMode] = useState<Mode>("real");
  const [workerName, setWorkerName] = useState(
    () => preference("sakshi.name") || "",
  );
  const [online, setOnline] = useState(navigator.onLine);
  const t = ui(lang);
  const [sarvam, setSarvam] = useState(false);
  const [llm, setLlm] = useState(false);
  const [livekit, setLivekit] = useState(false);
  const modelAvailable = useRef(false);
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
    () =>
      createSession(
        mode,
        () => langRef.current,
        () => modelAvailable.current,
      ),
    [mode],
  );
  useEffect(() => setMessages([]), [session]);
  const currentSession = useRef(session),
    refreshId = useRef(0);
  currentSession.current = session;
  const kit = useMemo(() => createVoiceKit(sarvam), [sarvam]);
  const metrics = useMemo(() => new VoiceMetricsCollector(), []);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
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
    savePreference("sakshi.lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    const controller = new AbortController();
    const check = () => {
      setOnline(navigator.onLine);
      void fetchBounded("/api/health", {
        signal: controller.signal,
        timeoutMs: 3000,
      })
        .then((r) => r.json())
        .then((j) => {
          if (!controller.signal.aborted) {
            setSarvam(!!j.sarvam);
            setLlm(!!j.llm);
            setLivekit(!!j.livekit);
            modelAvailable.current = !!j.llm;
          }
        })
        .catch(() => {
          /* Preserve configured provider through a temporary outage. */
        });
    };
    const offline = () => setOnline(false);
    check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("offline", offline);
    return () => {
      controller.abort();
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("offline", offline);
    };
  }, []);
  useEffect(() => {
    const update = () => {
      if (!document.hidden) void refresh();
    };
    const storage = (e: StorageEvent) => {
      if (e.key === "sakshi.revision") update();
    };
    window.addEventListener("sakshi:records", update);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", update);
    const timer = setInterval(update, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("sakshi:records", update);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", update);
    };
  }, [refresh]);

  const active = records?.session === session ? records : undefined;
  const shared = {
    session,
    lang,
    employers: active?.employers ?? [],
    txs: active?.txs ?? [],
    refresh,
    kit,
    metrics,
    workerName,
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
            <svg
              aria-hidden="true"
              width="25"
              height="25"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <path d="M5 3h13a1 1 0 0 1 1 1v17H6a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2Z" />
              <path d="M7 3v13M3 17h16M11 7h5M11 11h5" />
            </svg>
          </span>
          Sakshi
        </h1>
        <button
          className="account-button"
          aria-label={t("Settings")}
          aria-current={tab === "settings" ? "page" : undefined}
          onClick={() => setTab(tab === "settings" ? "speak" : "settings")}
        >
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="M4 7h16M4 17h16" />
            <circle cx="9" cy="7" r="3" fill="white" />
            <circle cx="15" cy="17" r="3" fill="white" />
          </svg>
          <span>{t("Settings")}</span>
        </button>
      </header>
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-y-auto px-5 pb-6"
      >
        {mode === "practice" && (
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
            <button
              className="mt-2 w-full underline"
              onClick={() => setMode("practice")}
            >
              {t("Try practice")}
            </button>
          </div>
        ) : !active ? (
          <p role="status" className="empty-state">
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
              </div>
            )}
            {(tab === "speak" || tab === "settings") && (
              <Speak
                {...shared}
                settings={tab === "settings"}
                messages={messages}
                setMessages={setMessages}
                mode={mode}
                setMode={setMode}
                setTab={setTab}
                setStatementFor={(id, period) => {
                  setStatementFor(id);
                  setStatementPeriod(period);
                }}
                sarvam={sarvam}
                llm={llm}
                livekit={livekit}
                setWorkerName={(n) => {
                  setWorkerName(n);
                  savePreference("sakshi.name", n);
                }}
              />
            )}
            {tab === "ledger" && <Ledger {...shared} />}
            {tab === "statement" && (
              <Statement
                {...shared}
                initialEmployer={statementFor}
                initialPeriod={statementPeriod}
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
            onClick={() => setTab(id)}
            aria-current={tab === id}
            className={`text-base font-semibold ${tab === id ? "text-brand-700 border-t-4 border-brand-700" : "text-ink/60 border-t-4 border-transparent"}`}
          >
            <svg
              aria-hidden="true"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              {id === "speak" ? (
                <>
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
                </>
              ) : id === "ledger" ? (
                <>
                  <path d="M4 3h16v18H4zM8 3v18M11 8h6M11 12h6M11 16h4" />
                </>
              ) : (
                <>
                  <path d="M6 2h9l4 4v16H6zM14 2v5h5M9 12h7M9 16h7" />
                </>
              )}
            </svg>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

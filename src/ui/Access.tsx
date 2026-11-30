import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Lang } from "../domain/types";
import { fetchBounded } from "../voice/http";
import App from "./App";
import { LANGS, preference, savePreference, workspacePreferences, type Workspace } from "./preferences";
import Welcome from "./Welcome";
import "./welcome.css";

export type Challenge = { phone: string; expiresAt: number; resendAt: number };
type VerifiedAccount = { id: string; expiresAt: number };
export type AuthMode = "off" | "demo" | "sms";
type AuthStatus = {
  mode: AuthMode;
  account: VerifiedAccount | null;
  challenge: Challenge | null;
};
const signedOut: AuthStatus = { mode: "off", account: null, challenge: null };
const tabKey = "sakshi.notebook";
const accountEvent = "sakshi.account.changed";
const paths = ["/", "/otp", "/guest", "/app", "/app/settings", "/terms", "/privacy"] as const;
type Path = (typeof paths)[number];
const currentPath = (): Path => paths.find((path) => path === location.pathname) ?? "/";

function tabNotebook(mode?: "guest" | "legacy" | null) {
  try {
    if (mode === null) sessionStorage.removeItem(tabKey);
    if (mode) sessionStorage.setItem(tabKey, mode);
    const saved = sessionStorage.getItem(tabKey);
    return saved === "guest" || saved === "legacy" ? saved : undefined;
  } catch {
    return mode ?? undefined;
  }
}

class AuthError extends Error {
  constructor(readonly code: string, readonly retryAfterMs?: number) {
    super(code);
  }
}

async function auth<T>(endpoint: string, init: RequestInit = {}): Promise<T> {
  const response = await fetchBounded("/api/auth/" + endpoint, {
    cache: "no-store", credentials: "same-origin", ...init, signal: init.signal ?? undefined,
    timeoutMs: 10_000,
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new AuthError(result.error, result.retryAfterMs);
  return result as T;
}

const jsonPost = (data: object): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

export default function Access() {
  const [path, setPath] = useState(currentPath);
  const [lang, setLang] = useState<Lang>(
    () => LANGS.find(({ id }) => id === preference("sakshi.lang"))?.id ?? "te-IN",
  );
  const [authStatus, setAuthStatus] = useState<AuthStatus>();
  const [networkError, setNetworkError] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const [phone, setPhone] = useState("");
  const [local, setLocal] = useState(() => tabNotebook());
  const [legacy, setLegacy] = useState(false);
  const [exitError, setExitError] = useState(false);
  const authRevision = useRef(0);
  const settingsClosing = useRef(false);
  const settingsOpen = path === "/app/settings";
  const inNotebook = path === "/app" || settingsOpen;
  const account = authStatus?.account;
  const accountId = account?.id;
  const workspace = useMemo<Workspace | undefined>(
    () => accountId ? { kind: "account", id: accountId } : local ? { kind: local } : undefined,
    [accountId, local],
  );

  const go = useCallback((next: Path, replace = false) => {
    if (window.location.pathname !== next) {
      const state = next === "/app/settings" && location.pathname === "/app"
        ? { ...history.state, sakshiSettings: true }
        : null;
      if (replace) history.replaceState(state, "", next);
      else history.pushState(state, "", next);
    }
    setPath(next);
    setError("");
  }, []);

  useEffect(() => {
    const pop = () => {
      settingsClosing.current = false;
      setPath(currentPath());
      setError("");
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    savePreference("sakshi.lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (typeof indexedDB === "undefined") return;
    if (typeof indexedDB.databases !== "function") {
      setLegacy(preference("sakshi.revision") !== null);
      return;
    }
    void indexedDB.databases()
      .then((databases) => setLegacy(databases.some(({ name }) => name === "sakshi")))
      .catch(() => setLegacy(preference("sakshi.revision") !== null));
  }, []);

  const check = useCallback(async (signal?: AbortSignal, initial = false) => {
    const revision = authRevision.current;
    try {
      const next = await auth<AuthStatus>("session", { signal });
      if (signal?.aborted || revision !== authRevision.current) return;
      if (next.account) {
        tabNotebook(null);
        setLocal(undefined);
      }
      setNetworkError(false);
      setAuthStatus(next);
    } catch {
      if (!signal?.aborted && revision === authRevision.current) {
        setNetworkError(true);
        if (initial) setAuthStatus(signedOut);
      }
    } finally {
      if (initial && !signal?.aborted) setChecking(false);
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void check(ctl.signal, true);
    const online = () => void check(ctl.signal);
    const changed = (event: StorageEvent) => {
      if (event.key !== accountEvent) return;
      authRevision.current++;
      if (event.newValue?.startsWith("logout:")) {
        setAuthStatus((state) => state && { ...state, account: null, challenge: null });
      }
      void check(ctl.signal);
    };
    window.addEventListener("online", online);
    window.addEventListener("storage", changed);
    return () => {
      ctl.abort();
      window.removeEventListener("online", online);
      window.removeEventListener("storage", changed);
    };
  }, [check]);
  useEffect(() => {
    if (!account) return;
    const expires = setTimeout(() => {
      setAuthStatus((state) => state?.account?.id === account.id
        ? { ...state, account: null, challenge: null } : state);
    }, Math.max(0, account.expiresAt - Date.now()));
    return () => clearTimeout(expires);
  }, [account]);

  useEffect(() => {
    if (checking || path === "/privacy" || path === "/terms") return;
    if (accountId && !inNotebook) go("/app", true);
    else if (inNotebook && !workspace) go("/", true);
    else if (path === "/otp" && !authStatus?.challenge) go("/", true);
  }, [accountId, authStatus?.challenge, checking, go, inNotebook, path, workspace]);

  async function action(run: () => Promise<void>) {
    authRevision.current++;
    setError("");
    setBusy(true);
    try {
      await run();
      setNetworkError(false);
    } catch (failure) {
      if (failure instanceof AuthError && failure.retryAfterMs)
        setRetryAt(Date.now() + failure.retryAfterMs);
      setError(failure instanceof AuthError ? failure.code : "network");
    } finally {
      setBusy(false);
    }
  }
  function sendCode(input: string) {
    return action(async () => {
      const result = await auth<Challenge & { mode: AuthMode }>("challenge", jsonPost({ phone: input }));
      setAuthStatus({ mode: result.mode, account: null, challenge: result });
      setRetryAt(0);
      go("/otp");
    });
  }
  function verify(code: string) {
    return action(async () => {
      const result = await auth<{ account: VerifiedAccount }>("verify", jsonPost({ code }));
      tabNotebook(null);
      setLocal(undefined);
      setAuthStatus({ mode: authStatus?.mode ?? "off", account: result.account, challenge: null });
      setPhone("");
      go("/app", true);
      savePreference(accountEvent, "login:" + crypto.randomUUID());
    });
  }
  function openLocal(kind: "guest" | "legacy", name?: string) {
    if (kind === "guest") workspacePreferences({ kind }).set("name", name?.trim() ?? "");
    tabNotebook(kind);
    setLocal(kind);
    go("/app");
  }
  function edit() {
    return action(async () => {
      await auth("challenge", { method: "DELETE" });
      setPhone(authStatus?.challenge?.phone.slice(3) ?? phone);
      setAuthStatus((state) => state && { ...state, challenge: null });
      setRetryAt(0);
      go("/", true);
    });
  }
  async function exit() {
    setExitError(false);
    if (account) {
      authRevision.current++;
      setBusy(true);
      try {
        await auth("session", { method: "DELETE" });
        setAuthStatus((state) => state && { ...state, account: null, challenge: null });
        savePreference(accountEvent, "logout:" + crypto.randomUUID());
      } catch {
        setExitError(true);
        return;
      } finally {
        setBusy(false);
      }
    }
    tabNotebook(null);
    setLocal(undefined);
    go("/", true);
  }

  function toggleSettings() {
    if (location.pathname === "/app") {
      go("/app/settings");
    } else if (location.pathname === "/app/settings" && !settingsClosing.current) {
      if (history.state?.sakshiSettings === true) {
        settingsClosing.current = true;
        history.back();
      } else {
        go("/app", true);
      }
    }
  }

  if (inNotebook && workspace && (!checking || workspace.kind !== "legacy")) {
    const key = workspace.kind === "account" ? accountId : workspace.kind;
    return <App key={key} workspace={workspace} lang={lang} setLang={setLang}
      onExit={() => void exit()} exiting={busy} exitError={exitError}
      settingsOpen={settingsOpen} toggleSettings={toggleSettings}
      demoAccount={workspace.kind === "account" && authStatus?.mode === "demo"} />;
  }
  const screen = path === "/app" || path === "/app/settings" ? "/" : path;
  return <Welcome key={screen} screen={screen}
    lang={lang} setLang={setLang} mode={authStatus?.mode ?? "off"}
    challenge={authStatus?.challenge ?? null} phone={phone} setPhone={setPhone}
    checking={checking} busy={busy} error={error} networkError={networkError}
    retryAt={retryAt} hasLegacy={legacy} onNavigate={go}
    onSend={(input) => void sendCode(input)} onVerify={(code) => void verify(code)}
    onEdit={() => void edit()} onGuest={(name) => openLocal("guest", name)}
    onLegacy={() => openLocal("legacy")}
    onRetry={() => { setChecking(true); void check(undefined, true); }} />;
}

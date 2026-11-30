import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, LockKeyhole, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import type { Lang } from "../domain/types";
import { ui } from "../i18n/ui";
import type { AuthMode, Challenge } from "./Access";
import { LANGS } from "./preferences";

type Screen = "/" | "/otp" | "/guest" | "/terms" | "/privacy";
type Props = {
  screen: Screen; lang: Lang; setLang: (lang: Lang) => void;
  mode: AuthMode; challenge: Challenge | null;
  phone: string; setPhone: (phone: string) => void;
  busy: boolean; checking: boolean; networkError: boolean;
  error: string; retryAt: number; hasLegacy: boolean;
  onNavigate: (path: Screen) => void;
  onSend: (phone: string) => void; onVerify: (code: string) => void;
  onEdit: () => void; onGuest: (name?: string) => void;
  onLegacy: () => void; onRetry: () => void;
};

const errorLabels = {
  invalid_phone: "Invalid mobile number",
  invalid_code: "Incorrect OTP",
  code_expired: "Code expired",
  attempts_exhausted: "OTP attempts exhausted",
  rate_limited: "Try again after the countdown",
  delivery_failed: "Could not send a code",
  verification_failed: "Could not verify the code",
  otp_unavailable: "Mobile sign-in unavailable",
  request_pending: "Request already in progress",
  network: "Could not reach sign-in service",
} as const;

// Numeric keyboards may insert Telugu or Devanagari digits.
function digits(value: string, length: number) {
  return value.replace(/[౦-౯०-९]/g, (char) =>
    String(char.charCodeAt(0) - (char >= "౦" ? 0x0c66 : 0x0966)),
  ).replace(/[^0-9]/g, "").slice(0, length);
}

export default function Welcome(p: Props) {
  const t = ui(p.lang);
  const title = useRef<HTMLHeadingElement>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [now, setNow] = useState(Date.now);
  const deadline = Math.max(p.retryAt, p.challenge?.resendAt ?? 0);
  const expiry = p.challenge?.expiresAt ?? 0;
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const codeExpired = Boolean(expiry && expiry <= now);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    setNow(Date.now());
    if (Math.max(deadline, expiry) <= Date.now()) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= Math.max(deadline, expiry)) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline, expiry]);

  const link = (event: MouseEvent<HTMLAnchorElement>, path: Screen) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    p.onNavigate(path);
  };
  const heading = (text: string) => <h1 ref={title} tabIndex={-1}>{text}</h1>;
  const back = <a className="access-back" href="/" onClick={(e) => link(e, "/")}>
    <ArrowLeft size={17} aria-hidden="true" /> {t("Back to welcome")}
  </a>;
  const guestLink = <button className="secondary-button access-secondary" type="button"
    disabled={p.busy} onClick={() => p.onNavigate("/guest")}>
    <UserRound size={20} aria-hidden="true" /> {t("Continue as Guest")}
  </button>;
  const message = invalid ? (p.screen === "/otp" ? "Enter all six digits" : "Invalid mobile number")
    : p.error ? errorLabels[p.error as keyof typeof errorLabels] ?? "Could not reach sign-in service"
    : "";
  const alert = message ? <p className="access-error" role="alert" id="access-error">{t(message)}</p> : null;
  const submitPhone = (e: FormEvent) => {
    e.preventDefault();
    if (!/^[6-9][0-9]{9}$/.test(p.phone)) return setInvalid(true);
    p.onSend(p.phone);
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!/^[0-9]{6}$/.test(code)) return setInvalid(true);
    p.onVerify(code);
  };

  let panel: ReactNode;
  if (p.screen === "/privacy" || p.screen === "/terms") {
    const privacy = p.screen === "/privacy";
    panel = <>
      {back}
      {heading(t(privacy ? "Privacy Policy" : "Terms"))}
      <p>{t(privacy ? "Privacy on-device" : "Terms about records")}</p>
      <p>{t(privacy ? "Privacy about providers" : "Terms about practice")}</p>
    </>;
  } else if (p.screen === "/guest") {
    panel = <>
      {back}
      {heading(t("Continue as Guest"))}
      <p>{t("Guest name help")}</p>
      <form className="access-form" onSubmit={(e) => { e.preventDefault(); p.onGuest(name); }}>
        <label htmlFor="guest-name">{t("Your name optional")}</label>
        <input id="guest-name" value={name} placeholder={t("Guest")}
          autoComplete="given-name" maxLength={60} onChange={(e) => setName(e.target.value)} />
        <button className="primary-button access-primary" type="submit">
          {t("Open demo notebook")} <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
    </>;
  } else if (p.screen === "/otp" && p.challenge) {
    const challenge = p.challenge;
    panel = <>
      <button className="access-back" type="button" disabled={p.busy} onClick={p.onEdit}>
        <ArrowLeft size={17} aria-hidden="true" /> {t("Back to welcome")}
      </button>
      {heading(t("Verify your mobile number"))}
      <p>{t(p.mode === "demo" ? "Demo OTP instructions" : "SMS OTP instructions")}</p>
      <div className="access-number">
        <bdi>{challenge.phone.slice(0, 3)} {challenge.phone.slice(3)}</bdi>
        <button className="text-link" type="button" disabled={p.busy} onClick={p.onEdit}>{t("Edit")}</button>
      </div>
      <form className="access-form" noValidate onSubmit={submitCode}>
        <label htmlFor="otp-code">{t("Six-digit code")}</label>
        <input className="otp-input" id="otp-code" type="text" inputMode="numeric"
          autoComplete="one-time-code" autoCapitalize="off" value={code} dir="ltr"
          aria-invalid={invalid || p.error === "invalid_code"}
          aria-describedby={message ? "access-error" : undefined}
          onChange={(e) => { setCode(digits(e.target.value, 6)); setInvalid(false); }} />
        {alert}
        {codeExpired && <p role="status">{t("Code expired")}</p>}
        <button className="primary-button access-primary" type="submit"
          disabled={p.busy || codeExpired || p.error === "attempts_exhausted"}>
          {t(p.busy ? "Please wait" : "Verify and Continue")}
          <LockKeyhole size={19} aria-hidden="true" />
        </button>
      </form>
      <div className="access-resend">
        <button className="text-link" type="button" disabled={p.busy || seconds > 0}
          onClick={() => { setCode(""); setInvalid(false); p.onSend(challenge.phone.slice(3)); }}>
          {t("Resend OTP")}
        </button>
        {seconds > 0 && <span aria-label={t("Time before resend")} dir="ltr">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>}
      </div>
      {guestLink}
    </>;
  } else {
    panel = <>
      {heading(t("Welcome tagline"))}
      <p>{t("Welcome description")}</p>
      <form className="access-form" noValidate onSubmit={submitPhone}>
        <label htmlFor="mobile-number">{t("Mobile number")}</label>
        <div className="access-phone">
          <span aria-label={t("India country code")}>+91</span>
          <input id="mobile-number" type="tel" inputMode="numeric"
            autoComplete="tel-national" value={p.phone} placeholder="98765 43210"
            aria-invalid={invalid || p.error === "invalid_phone"}
            aria-describedby={message ? "access-error" : undefined}
            onChange={(e) => {
              const value = e.target.value.trim();
              p.setPhone(digits(value.startsWith("+91") ? value.slice(3) : value, 10));
              setInvalid(false);
            }} />
        </div>
        {alert}
        <button className="primary-button access-primary" type="submit"
          disabled={p.checking || p.busy || p.mode === "off" || seconds > 0}>
          {t(p.busy ? "Please wait" : "Continue with mobile number")}
          <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
      {p.checking && <p className="access-note" role="status">{t("Checking mobile sign-in")}</p>}
      {!p.checking && p.mode === "off" && <p className="access-note" role="status">
        {t(p.networkError ? "Could not reach sign-in service" : "Mobile sign-in unavailable")}
        {p.networkError && <> <button className="text-link" onClick={p.onRetry}>{t("Retry")}</button></>}
      </p>}
      {p.mode === "demo" && <p className="access-note">{t("Demo mobile sign-in")}</p>}
      {p.challenge && <button className="text-link" type="button" onClick={() => p.onNavigate("/otp")}>
        {t("Return to OTP")}
      </button>}
      {seconds > 0 && <p className="access-note">{t("Try again after the countdown")} {seconds}s</p>}
      {guestLink}
      {p.hasLegacy && <div className="access-legacy">
        <p>{t("Existing notebook help")}</p>
        <button className="text-link" type="button" disabled={p.busy} onClick={p.onLegacy}>
          {t("Open existing notebook")}
        </button>
      </div>}
    </>;
  }

  return (
    <div className="access-shell">
      <header className="access-header">
        <a className="brand access-brand" href="/" onClick={(e) => link(e, "/")}>
          <span className="brand-mark"><BookOpen size={23} strokeWidth={1.8} aria-hidden="true" /></span>
          <span>Sakshi</span>
        </a>
        <label className="access-language">
          <span className="sr-only">{t("Language")}</span>
          <select value={p.lang} onChange={(e) => p.setLang(e.target.value as Lang)}>
            {LANGS.map(({ id, label }) => <option key={id} value={id} lang={id}>{label}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </label>
      </header>
      <main className={`access-main${p.screen === "/" ? " access-welcome" : ""}`}>
        {p.screen === "/" && <div className="access-hero">
          <img src="/welcome-worker.jpg" alt="" width="960" height="720" />
        </div>}
        <section className="access-card" aria-busy={p.busy}>{panel}</section>
      </main>
      <footer className="access-footer">
        <a href="/terms" onClick={(e) => link(e, "/terms")}>{t("Terms")}</a>
        <a href="/privacy" onClick={(e) => link(e, "/privacy")}>{t("Privacy Policy")}</a>
      </footer>
    </div>
  );
}

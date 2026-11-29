import { useEffect, useRef } from "react";
import type { Lang } from "../domain/types";
import { ui } from "../i18n/ui";

export function VoiceConsent({
  lang,
  cloud,
  close,
  allow,
  help,
}: {
  lang: Lang;
  cloud: boolean;
  close: () => void;
  allow: () => void;
  help?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    t = ui(lang);
  useEffect(() => {
    const d = dialog.current,
      previous = document.activeElement;
    d?.showModal();
    return () => {
      d?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="mic-consent-title"
      aria-describedby="mic-consent-help"
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls =
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          );
        const first = controls[0],
          last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="consent-dialog"
    >
      <h2 id="mic-consent-title" className="text-xl font-bold">
        {t("Microphone consent")}
      </h2>
      <div id="mic-consent-help" className="my-4 space-y-3">
        {help ? (
          <p>{help}</p>
        ) : (
          <>
            <p>{t("Consent help")}</p>
            <p>{t(cloud ? "Cloud privacy" : "Browser privacy")}</p>
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button autoFocus className="secondary-button" onClick={close}>
          {t("Not now")}
        </button>
        <button className="primary-button" onClick={allow}>
          {t("Allow")}
        </button>
      </div>
    </dialog>
  );
}

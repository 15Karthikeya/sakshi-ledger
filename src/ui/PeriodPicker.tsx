import { CalendarDays, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { addDays, addMonths, isoDate, shortDate, validDate } from "../domain/dates";
import type { Lang } from "../domain/types";
import { ui } from "../i18n/ui";
export interface Period {
  from: string;
  to: string;
}
export default function PeriodPicker({
  lang,
  earliest,
  value,
  onChange,
  layout = "shortcuts",
}: {
  lang: Lang;
  earliest: string;
  value: Period;
  onChange: (value: Period) => void;
  layout?: "shortcuts" | "dates";
}) {
  const rangeId = useId();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const t = ui(lang),
    today = isoDate(new Date());
  const [draft, setDraft] = useState(value),
    [choice, setChoice] = useState(
      value.from === earliest && value.to === today ? "all" : "custom",
    );
  useEffect(() => setDraft(value), [value.from, value.to]);
  const valid =
    validDate(draft.from) &&
    validDate(draft.to) &&
    draft.from <= draft.to &&
    draft.to <= today;
  const options = [
    ["all", "All time"],
    ["7", "1 week"],
    ["14", "2 weeks"],
    ["21", "3 weeks"],
    ["m1", "1 month"],
    ["m2", "2 months"],
    ["m12", "1 year"],
  ] as const;
  const filters = (
    <div className={`period-picker ${layout}`}>
      {layout === "shortcuts" && (
        <fieldset className="period-shortcuts">
          <legend>{t("Show records for")}</legend>
          {options.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={choice === id}
              onClick={() => {
                setChoice(id);
                setDraft({
                  from:
                    id === "all"
                      ? earliest
                      : id.startsWith("m")
                        ? addMonths(today, -Number(id.slice(1)))
                        : addDays(today, 1 - Number(id)),
                  to: today,
                });
              }}
            >
              {t(label)}
            </button>
          ))}
        </fieldset>
      )}
      <div className="custom-period">
        <label className="field-label">
          {t("From")}
          <input
            type="date"
            value={draft.from}
            max={draft.to || today}
            aria-invalid={!valid}
            aria-describedby={!valid ? rangeId : undefined}
            onChange={(e) => {
              setChoice("custom");
              setDraft({ ...draft, from: e.target.value });
            }}
          />
        </label>
        <label className="field-label">
          {t("To")}
          <input
            type="date"
            value={draft.to}
            max={today}
            min={draft.from || undefined}
            aria-invalid={!valid}
            aria-describedby={!valid ? rangeId : undefined}
            onChange={(e) => {
              setChoice("custom");
              setDraft({ ...draft, to: e.target.value });
            }}
          />
        </label>
      </div>
      {!valid && (
        <p id={rangeId} role="alert" className="error-note">
          {t("Invalid range")}
        </p>
      )}
      <button
        className="secondary-button period-apply"
        disabled={!valid}
        onClick={() => {
          onChange(draft);
          if (disclosure.current) disclosure.current.open = false;
          summary.current?.focus();
        }}
      >
        <CalendarDays aria-hidden="true" size={17} />
        {t("Apply")}
      </button>
    </div>
  );
  return (
    <details className="period-disclosure" ref={disclosure}>
      <summary ref={summary}>
        <CalendarDays aria-hidden="true" size={18} />
        <span>
          <strong>{t("Filter dates")}</strong>
          <small>{value.from === earliest && value.to === today
            ? t("All time")
            : `${shortDate(value.from, lang)} – ${shortDate(value.to, lang)}`}</small>
        </span>
        <ChevronDown aria-hidden="true" size={18} />
      </summary>
      {filters}
    </details>
  );
}

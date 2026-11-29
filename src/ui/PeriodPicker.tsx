import { useState } from "react";
import { addDays, isoDate, validDate } from "../domain/dates";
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
}: {
  lang: Lang;
  earliest: string;
  value: Period;
  onChange: (value: Period) => void;
}) {
  const t = ui(lang),
    today = isoDate(new Date());
  const [choice, setChoice] = useState("all");
  const valid =
    validDate(value.from) &&
    validDate(value.to) &&
    value.from <= value.to &&
    value.to <= today;
  return (
    <div className="period-picker">
      <label className="field-label">
        {t("Show records for")}
        <select
          value={choice}
          onChange={(e) => {
            const next = e.target.value;
            setChoice(next);
            if (next !== "custom")
              onChange({
                from:
                  next === "month"
                    ? `${today.slice(0, 7)}-01`
                    : next === "30"
                      ? addDays(today, -29)
                      : earliest,
                to: today,
              });
          }}
        >
          <option value="all">{t("All time")}</option>
          <option value="month">{t("This month")}</option>
          <option value="30">{t("Last 30 days")}</option>
          <option value="custom">{t("Choose dates")}</option>
        </select>
      </label>
      {choice === "custom" && (
        <div className="custom-period">
          <label className="field-label">
            {t("From")}
            <input
              type="date"
              value={value.from}
              max={value.to || today}
              onChange={(e) => onChange({ ...value, from: e.target.value })}
            />
          </label>
          <span aria-hidden="true">—</span>
          <label className="field-label">
            {t("To")}
            <input
              type="date"
              value={value.to}
              max={today}
              onChange={(e) => onChange({ ...value, to: e.target.value })}
            />
          </label>
        </div>
      )}
      {!valid && (
        <p role="alert" className="error-note">
          {t("Invalid range")}
        </p>
      )}
    </div>
  );
}

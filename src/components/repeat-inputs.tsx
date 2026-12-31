"use client";

// The choice of how often something repeats, with the fields of an own rule. For
// tasks and events. What follows from the rule is shown by the caller.
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { TextField } from "@/components/ui/text-field";
import { formatWeekdays } from "@/lib/format";
import { presets, type Repeat } from "@/lib/recurrence/repeat";
import { frequencies, type Frequency } from "@/lib/recurrence/rule";

export type RepeatFieldName = "repeat" | "every" | "weekdays" | "monthDay" | "until" | "count";

type Props = {
  repeat: Repeat;
  errors: Partial<Record<RepeatFieldName, string>>;
  readOnly: boolean;
  onChange: (repeat: Repeat) => void;
  children?: ReactNode;
};

const selectClass =
  "min-h-11 w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink";

const units = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" } as const;

export function RepeatInputs({ repeat, errors, readOnly, onChange, children }: Props) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const id = useId();

  const set = (values: Partial<Repeat>) => {
    if (!readOnly) onChange({ ...repeat, ...values });
  };

  function choose(mode: Repeat["mode"]) {
    // Custom starts from what was chosen before.
    const before = presets.find((preset) => preset === repeat.mode);
    set({ mode, ...(mode === "custom" && before && { unit: before.toUpperCase() as Frequency }) });
  }

  const error = (field: RepeatFieldName) =>
    errors[field] && (
      <p id={`${id}-${field}-error`} className="text-sm text-danger-ink">
        {errors[field]}
      </p>
    );
  const invalid = (field: RepeatFieldName) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${id}-${field}-error` : undefined,
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="font-medium">
          {t("field.repeat")}
        </label>
        <select
          id={id}
          name="repeat"
          value={repeat.mode}
          aria-disabled={readOnly || undefined}
          {...invalid("repeat")}
          onChange={(event) => choose(event.target.value as Repeat["mode"])}
          className={selectClass}
        >
          {(["never", ...presets, "custom"] as const).map((mode) => (
            <option key={mode} value={mode}>
              {t(`repeat.${mode}`)}
            </option>
          ))}
          {repeat.mode === "other" && <option value="other">{t("repeat.other")}</option>}
        </select>
        {error("repeat")}
      </div>

      {repeat.mode === "custom" && (
        <fieldset className="flex flex-col gap-3 border-l-2 border-border pl-3">
          <legend className="sr-only">{t("repeat.customGroup")}</legend>
          <div className="grid grid-cols-2 gap-3">
            <TextField
              name="every"
              inputMode="numeric"
              autoComplete="off"
              label={t("repeat.every")}
              value={repeat.interval}
              error={errors.every}
              readOnly={readOnly}
              onChange={(event) => set({ interval: event.target.value })}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-unit`} className="font-medium">
                {t("repeat.unit")}
              </label>
              <select
                id={`${id}-unit`}
                name="unit"
                value={repeat.unit}
                aria-disabled={readOnly || undefined}
                onChange={(event) => set({ unit: event.target.value as Frequency })}
                className={selectClass}
              >
                {frequencies.map((frequency) => (
                  <option key={frequency} value={frequency}>
                    {t(`repeat.units.${units[frequency]}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {repeat.unit === "WEEKLY" && (
            <div
              role="group"
              aria-labelledby={`${id}-days`}
              aria-describedby={`${id}-days-hint`}
              className="flex flex-col gap-1"
            >
              <span id={`${id}-days`} className="font-medium">
                {t("repeat.weekdays")}
              </span>
              <p id={`${id}-days-hint`} className="text-sm text-muted">
                {t("repeat.weekdaysHint")}
              </p>
              <div className="grid grid-cols-2 gap-x-3">
                {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                  <label key={day} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      name="weekdays"
                      checked={repeat.weekdays.includes(day)}
                      aria-disabled={readOnly || undefined}
                      onChange={(event) =>
                        set({
                          weekdays: event.target.checked
                            ? [...repeat.weekdays, day].sort((a, b) => a - b)
                            : repeat.weekdays.filter((other) => other !== day),
                        })
                      }
                      className="size-5 accent-accent"
                    />
                    {formatWeekdays([day], { locale })}
                  </label>
                ))}
              </div>
              {error("weekdays")}
            </div>
          )}

          {repeat.unit === "MONTHLY" && (
            <TextField
              name="monthDay"
              inputMode="numeric"
              autoComplete="off"
              label={t("repeat.monthDay")}
              hint={t("repeat.monthDayHint")}
              value={repeat.monthDay}
              error={errors.monthDay}
              readOnly={readOnly}
              onChange={(event) => set({ monthDay: event.target.value })}
            />
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-end`} className="font-medium">
              {t("repeat.end")}
            </label>
            <select
              id={`${id}-end`}
              name="end"
              value={repeat.end}
              aria-disabled={readOnly || undefined}
              onChange={(event) => set({ end: event.target.value as Repeat["end"] })}
              className={selectClass}
            >
              <option value="never">{t("repeat.ends.never")}</option>
              <option value="until">{t("repeat.ends.until")}</option>
              <option value="count">{t("repeat.ends.count")}</option>
            </select>
          </div>
          {repeat.end === "until" && (
            <TextField
              type="date"
              name="until"
              max="9999-12-31"
              label={t("repeat.until")}
              value={repeat.until}
              error={errors.until}
              readOnly={readOnly}
              onChange={(event) => set({ until: event.target.value })}
            />
          )}
          {repeat.end === "count" && (
            <TextField
              name="count"
              inputMode="numeric"
              autoComplete="off"
              label={t("repeat.count")}
              hint={t("repeat.countHint")}
              value={repeat.count}
              error={errors.count}
              readOnly={readOnly}
              onChange={(event) => set({ count: event.target.value })}
            />
          )}
        </fieldset>
      )}

      {children}
    </div>
  );
}

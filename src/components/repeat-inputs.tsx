"use client";

// The choice of how often something repeats, with the fields of an own rule. For
// tasks and events. What follows from the rule is shown by the caller.
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { Select } from "@/components/ui/select";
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

  return (
    <div className="flex flex-col gap-3">
      <Select<Repeat["mode"]>
        name="repeat"
        label={t("field.repeat")}
        value={repeat.mode}
        disabled={readOnly}
        error={errors.repeat}
        options={[
          ...(["never", ...presets, "custom"] as const).map((mode) => ({
            value: mode,
            label: t(`repeat.${mode}`),
          })),
          ...(repeat.mode === "other"
            ? [{ value: "other" as const, label: t("repeat.other") }]
            : []),
        ]}
        onChange={choose}
      />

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
            <Select<Frequency>
              name="unit"
              label={t("repeat.unit")}
              value={repeat.unit}
              disabled={readOnly}
              options={frequencies.map((frequency) => ({
                value: frequency,
                label: t(`repeat.units.${units[frequency]}`),
              }))}
              onChange={(unit) => set({ unit })}
            />
          </div>

          {repeat.unit === "WEEKLY" && (
            <div
              role="group"
              aria-labelledby={`${id}-days`}
              aria-describedby={`${id}-days-hint${errors.weekdays ? ` ${id}-weekdays-error` : ""}`}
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
                      aria-invalid={errors.weekdays ? true : undefined}
                      aria-describedby={errors.weekdays ? `${id}-weekdays-error` : undefined}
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

          <Select<Repeat["end"]>
            name="end"
            label={t("repeat.end")}
            value={repeat.end}
            disabled={readOnly}
            options={(["never", "until", "count"] as const).map((end) => ({
              value: end,
              label: t(`repeat.ends.${end}`),
            }))}
            onChange={(end) => set({ end })}
          />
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

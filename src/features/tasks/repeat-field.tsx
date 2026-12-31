"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { TextField } from "@/components/ui/text-field";
import { formatPlainDate, formatWeekdays } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { frequencies, parseRule, type Frequency } from "@/lib/recurrence/rule";

import { restartable, toDraft, type Draft, type FieldName } from "./draft";
import { presets, ruleOf, type Repeat } from "./repeat";
import type { TaskView } from "./types";
import { useNextDates } from "./use-next-dates";

type RepeatFieldProps = {
  draft: Draft;
  /** The saved task, or null for a new one. */
  base: TaskView | null;
  errors: Partial<Record<FieldName, string>>;
  readOnly: boolean;
  /** The date that was filled in because a repetition needs one. */
  proposed: boolean;
  onChange: (repeat: Repeat) => void;
  onRestart: (restart: boolean) => void;
};

/** A change is read out when nothing has been typed for this long. */
const SETTLED = 800;

const selectClass =
  "min-h-11 w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink";

const units = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" } as const;

/** How often a task repeats, with the rule in words and the dates that follow. */
export function RepeatField(props: RepeatFieldProps) {
  const { draft, base, errors, readOnly, proposed, onChange, onRestart } = props;
  const t = useTranslations("Tasks");
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  const id = useId();
  const { repeat, dueDate } = draft;

  const set = (values: Partial<Repeat>) => {
    if (!readOnly) onChange({ ...repeat, ...values });
  };

  const rule = ruleOf(repeat);
  const valid = rule !== null && "rule" in parseRule(rule);
  // The series keeps its start as long as the rule stays, unless it starts again.
  const kept = (rule === base?.recurrenceRule && base?.recurrenceStart) || "";
  // Offered where keeping the start and starting again differ.
  const offered = !!base && restartable(toDraft(base), draft) && kept !== dueDate;
  const restarts = offered && draft.restart;
  const start = (!restarts && kept) || dueDate;
  const parts = valid ? describeRule(rule, start || null) : null;
  const query =
    valid && dueDate && start
      ? new URLSearchParams({ rule, start, dueDate, ...(base && { task: base.id }) }).toString()
      : null;
  const next = useNextDates(query);
  const date = (value: string) => formatPlainDate(value, { locale });
  const text = parts && recurrenceText(parts, words, locale);

  const coming =
    next === null
      ? null
      : next === "loading" || next === "failed"
        ? t(`repeat.${next}`)
        : "blocked" in next
          ? t(next.blocked === "exists" ? "repeat.blockedExists" : "repeat.blockedDeleted")
          : next.dates.length === 0
            ? t("repeat.last")
            : t("repeat.next", { dates: next.dates.map(date).join(" · ") });

  // A count is of the series, and a new series counts from the start.
  const countsAgain =
    !!base?.recurrenceRule &&
    parts?.end.type === "count" &&
    (rule !== base.recurrenceRule || start !== base.recurrenceStart)
      ? t("repeat.countAgain", { count: parts.end.count })
      : null;

  // Read out after a change, not on opening, and not for every key.
  const changed = !base || rule !== base.recurrenceRule || dueDate !== (base.dueDate ?? "");
  const spoken =
    !changed || repeat.mode === "never"
      ? ""
      : next === "loading"
        ? null
        : [proposed && t("repeat.proposed", { date: date(dueDate) }), text, coming, countsAgain]
            .filter(Boolean)
            .join(" ");
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (spoken === null) return;
    const timer = setTimeout(() => setSaid(spoken), spoken ? SETTLED : 0);
    return () => clearTimeout(timer);
  }, [spoken]);

  function choose(mode: Repeat["mode"]) {
    // Custom starts from what was chosen before.
    const before = presets.find((preset) => preset === repeat.mode);
    set({ mode, ...(mode === "custom" && before && { unit: before.toUpperCase() as Frequency }) });
  }

  const error = (field: FieldName) =>
    errors[field] && (
      <p id={`${id}-${field}-error`} className="text-sm text-danger-ink">
        {errors[field]}
      </p>
    );
  const invalid = (field: FieldName) => ({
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

      {repeat.mode !== "never" && (
        <div data-repeat-summary className="flex flex-col gap-1 text-sm">
          {proposed && <p>{t("repeat.proposed", { date: date(dueDate) })}</p>}
          {repeat.mode === "other" && (
            <p className="break-words">{t("repeat.unsupported", { rule: repeat.stored })}</p>
          )}
          {text && <p className="font-medium">{text}</p>}
          {coming && <p className="text-muted">{coming}</p>}
          {countsAgain && <p>{countsAgain}</p>}
          {offered && (
            <div>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-base">
                <input
                  type="checkbox"
                  name="restart"
                  checked={draft.restart}
                  aria-disabled={readOnly || undefined}
                  aria-describedby={`${id}-restart-hint`}
                  onChange={(event) => onRestart(event.target.checked)}
                  className="size-5 shrink-0 accent-accent"
                />
                {t("repeat.restart")}
              </label>
              <p id={`${id}-restart-hint`} className="text-muted">
                {t("repeat.restartHint")}
              </p>
            </div>
          )}
          {parts?.frequency === "MONTHLY" && parts.day !== null && parts.day > 28 && (
            <p className="text-muted">{t("repeat.shortMonths", { day: parts.day })}</p>
          )}
          {parts?.frequency === "YEARLY" && start.endsWith("-02-29") && (
            <p className="text-muted">{t("repeat.leapYears")}</p>
          )}
          {base?.recurrenceRule && (
            <p className="text-muted">
              {t(base.status === "open" ? "repeat.scope" : "repeat.scopeDone")}
            </p>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

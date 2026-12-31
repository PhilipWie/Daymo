"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { RepeatInputs } from "@/components/repeat-inputs";
import { formatPlainDate } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { parseRule } from "@/lib/recurrence/rule";

import { restartable, toDraft, type Draft, type FieldName } from "./draft";
import { ruleOf, type Repeat } from "@/lib/recurrence/repeat";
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

/** How often a task repeats, with the rule in words and the dates that follow. */
export function RepeatField(props: RepeatFieldProps) {
  const { draft, base, errors, readOnly, proposed, onChange, onRestart } = props;
  const t = useTranslations("Tasks");
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  const id = useId();
  const { repeat, dueDate } = draft;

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

  return (
    <RepeatInputs
      repeat={repeat}
      errors={errors}
      readOnly={readOnly}
      onChange={onChange}
    >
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
    </RepeatInputs>
  );
}

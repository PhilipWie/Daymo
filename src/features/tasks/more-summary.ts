// The line beside "More": what is set behind it, in words.
import { useLocale, useTranslations } from "next-intl";

import { formatPlainDate, formatPlainTime, type PlainDate } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { ruleOf, type Repeat } from "@/lib/recurrence/repeat";
import { parseRule } from "@/lib/recurrence/rule";
import { dueDateSchema } from "@/lib/task-input";
import type { TaskPriority } from "@/lib/task-values";

/** The input of a form, which may be empty or half typed. */
export type Summary = {
  date: string;
  /** `HH:MM`, or a word such as "all day". */
  time: string;
  /** Only for an end on a later day than `date`. */
  endDate?: PlainDate;
  endTime?: string;
  /** The length, for a task. */
  minutes?: string;
  repeat: Repeat;
  /** What the repetition counts from, if that is not `date`. */
  start?: string;
  notes: string;
  priority?: TaskPriority;
  tags?: string[];
};

const isTime = (value: string) => /^\d\d:\d\d$/.test(value);

function later(time: string, minutes: number) {
  const total = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes) % 1440;
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(total / 60))}:${two(total % 60)}`;
}

/** The repetition in words, or nothing while it is no rule that has words. */
export function useRuleText() {
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  return (repeat: Repeat, start: string) => {
    const rule = ruleOf(repeat);
    if (rule === null || !("rule" in parseRule(rule))) return null;
    const parts = describeRule(rule, dueDateSchema.safeParse(start).success ? start : null);
    return parts && { parts, text: recurrenceText(parts, words, locale) };
  };
}

export function useMoreSummary() {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const ruleText = useRuleText();

  const day = (date: PlainDate) => {
    const thisYear = date.startsWith(String(new Date().getFullYear()));
    const year = thisYear ? undefined : "numeric";
    const options = { weekday: "short", day: "numeric", month: "short", year } as const;
    return formatPlainDate(date, { locale, options });
  };
  const clock = (time: string) => (isTime(time) ? formatPlainTime(time, { locale }) : time);

  return (summary: Summary) => {
    const { date, time, endDate, endTime = "", repeat, notes, priority, tags = [] } = summary;
    const minutes = /^\d+$/.test(summary.minutes?.trim() ?? "") ? Number(summary.minutes) : 0;
    const parts: string[] = [];
    // An end a day or more later would read as one of the same day.
    const ends = minutes > 0 && minutes < 1440 && isTime(time);
    const dated = dueDateSchema.safeParse(date).success;
    if (dated && endDate && dueDateSchema.safeParse(endDate).success) {
      const at = (on: string, when: string) => [day(on), clock(when)].filter(Boolean).join(", ");
      // Whole days say so once.
      parts.push(`${day(date)}${endTime ? `, ${clock(time)}` : ""} – ${at(endDate, endTime)}`);
    } else if (dated) {
      const end = endTime || (ends ? later(time, minutes) : "");
      const times = time && end ? `${clock(time)}–${clock(end)}` : clock(time);
      parts.push([day(date), times].filter(Boolean).join(", "));
    } else if (time) {
      parts.push(clock(time));
    }
    if (minutes && !(dated && ends)) parts.push(t("summaryMinutes", { minutes }));
    // Before the repetition, which is long and may be cut.
    if (notes.trim()) parts.push(t("field.notes"));
    if (repeat.mode !== "never") {
      parts.push(ruleText(repeat, summary.start ?? date)?.text ?? t("field.repeat"));
    }
    if (priority && priority !== "none") {
      parts.push(`${t("field.priority")}: ${t(`priority.${priority}`)}`);
    }
    parts.push(...tags.map((tag) => `#${tag}`));
    return parts.join(" · ");
  };
}

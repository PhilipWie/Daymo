// A rule in words. `describeRule` gives its parts, `recurrenceText` puts them
// into the messages of the `Recurrence` namespace.
import { formatPlainDate, formatWeekdays, type PlainDate } from "../format";
import type { Locale } from "../locale";

import { isoWeekday } from "./dates";
import { parseRule, type Frequency } from "./rule";

export type RuleDescription = {
  frequency: Frequency;
  interval: number;
  /** ISO weekdays of a weekly rule, empty for other rules. */
  weekdays: number[];
  /** The day of the month of a monthly rule, else null. */
  day: number | null;
  /** The date whose day and month repeat in a yearly rule, else null. */
  date: PlainDate | null;
  end: { type: "never" } | { type: "until"; date: PlainDate } | { type: "count"; count: number };
};

/**
 * The parts of a stored rule. `start` is `recurrenceStart`, which gives the days
 * that the rule does not name. Null for a rule that is not supported.
 */
export function describeRule(text: string, start: PlainDate | null): RuleDescription | null {
  const parsed = parseRule(text);
  if (!("rule" in parsed)) return null;
  const { frequency, interval, weekdays, monthDay, until, count } = parsed.rule;
  let days = weekdays;
  if (frequency === "WEEKLY" && days.length === 0 && start) days = [isoWeekday(start)];
  let day = monthDay;
  if (frequency === "MONTHLY" && day === null && start) day = Number(start.slice(8, 10));
  return {
    frequency,
    interval,
    weekdays: days,
    day,
    date: frequency === "YEARLY" ? start : null,
    end:
      until !== null
        ? { type: "until", date: until }
        : count !== null
          ? { type: "count", count }
          : { type: "never" },
  };
}

/** The `t` of `useTranslations("Recurrence")` or `getTranslations("Recurrence")`. */
type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;
type MessageKey =
  | "daily"
  | "weekly"
  | "weeklyOn"
  | "monthly"
  | "monthlyOn"
  | "yearly"
  | "yearlyOn"
  | "until"
  | "count";

export function recurrenceText(rule: RuleDescription, t: Translate, locale: Locale): string {
  const { frequency, interval, weekdays, day, date, end } = rule;
  let text: string;
  if (frequency === "DAILY") {
    text = t("daily", { interval });
  } else if (frequency === "WEEKLY") {
    text = weekdays.length
      ? t("weeklyOn", { interval, days: formatWeekdays(weekdays, { locale }) })
      : t("weekly", { interval });
  } else if (frequency === "MONTHLY") {
    text = day === null ? t("monthly", { interval }) : t("monthlyOn", { interval, day });
  } else {
    const options = { day: "numeric", month: "long" } as const;
    text =
      date === null
        ? t("yearly", { interval })
        : t("yearlyOn", { interval, date: formatPlainDate(date, { locale, options }) });
  }
  if (end.type === "until") {
    return t("until", { rule: text, date: formatPlainDate(end.date, { locale }) });
  }
  return end.type === "count" ? t("count", { rule: text, count: end.count }) : text;
}

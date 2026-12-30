// The repetition rules that quick add can produce, as RFC 5545 rules without
// DTSTART. Issue #27 defines recurrence for the services. Only this file and the
// phrases that build a `Repetition` should have to change with it.

import { fromDayNumber, weekdayOf } from "./calendar";

export type Repetition = {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  /** Every how many days, weeks, months or years. 1 to 999. */
  interval: number;
  /** For weekly rules: 0 is Monday, 6 is Sunday. Sorted and without duplicates. */
  weekdays: readonly number[];
  /**
   * For monthly rules: 1 to 31. RFC 5545 skips the months that lack the day, so
   * a rule for the 31st does not occur in April. It is not moved to the 30th.
   */
  monthDay?: number;
};

const weekdayCodes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export function toRule({ frequency, interval, weekdays, monthDay }: Repetition): string {
  const parts = [`FREQ=${frequency}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (weekdays.length > 0) {
    parts.push(`BYDAY=${weekdays.map((weekday) => weekdayCodes[weekday]).join(",")}`);
  }
  if (monthDay) parts.push(`BYMONTHDAY=${monthDay}`);
  return parts.join(";");
}

/** The first day on or after `from` on which the repetition can start. */
export function firstOccurrence({ weekdays, monthDay }: Repetition, from: number): number {
  const allowed = (day: number) =>
    (weekdays.length === 0 || weekdays.includes(weekdayOf(day))) &&
    (!monthDay || fromDayNumber(day).day === monthDay);
  let day = from;
  // At most 62 steps: two months in a row never both lack a day.
  while (!allowed(day)) day += 1;
  return day;
}

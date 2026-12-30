// The repetition rules that quick add can produce, as RFC 5545 rules without
// DTSTART. Issue #27 defines recurrence for the services. Only this file and the
// phrases that build a `Repetition` should have to change with it.

import { weekdayOf } from "./calendar";

export type Repetition = {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  /** Every how many days, weeks, months or years. 1 to 999. */
  interval: number;
  /** For weekly rules: 0 is Monday, 6 is Sunday. Sorted and without duplicates. */
  weekdays: readonly number[];
};

const weekdayCodes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export function toRule({ frequency, interval, weekdays }: Repetition): string {
  const parts = [`FREQ=${frequency}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (weekdays.length > 0) {
    parts.push(`BYDAY=${weekdays.map((weekday) => weekdayCodes[weekday]).join(",")}`);
  }
  return parts.join(";");
}

/** The first day on or after `from` on which the repetition can start. */
export function firstOccurrence({ weekdays }: Repetition, from: number): number {
  if (weekdays.length === 0) return from;
  let day = from;
  while (!weekdays.includes(weekdayOf(day))) day += 1;
  return day;
}

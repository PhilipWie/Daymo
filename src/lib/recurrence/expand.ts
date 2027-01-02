// The only module that uses the recurrence library, so that it can be replaced.
// Dates are plain dates: the library gets them as DATE values and calculates in
// UTC, whatever the time zone of the server.
import { RRuleTemporal } from "rrule-temporal";

import type { PlainDate } from "../format";

import { addDays } from "./dates.ts";
import { formatRule, parseRule, type Frequency } from "./rule.ts";

const compact = (date: PlainDate) => date.replaceAll("-", "");
const instant = (date: PlainDate) => new Date(`${date}T00:00:00Z`);

function expansionOf(rule: string, start: PlainDate) {
  // Only a rule of the accepted subset gets to the library.
  const parsed = parseRule(rule);
  if (!("rule" in parsed)) throw new Error("Not a supported recurrence rule.");
  const expansion = new RRuleTemporal({
    rruleString: `DTSTART;VALUE=DATE:${compact(start)}\nRRULE:${formatRule(parsed.rule)}`,
    includeDtstart: true,
  });
  return { expansion, ...parsed.rule };
}

// The library gives up after 10,000 periods (days, weeks, months or years as the
// frequency says, those without a date included). Only a monthly rule can stop
// matching for good, such as day 31 every twelfth month from February. One that
// matches does so again long before the limit, or after the year 9999, where no
// dates are. So for a monthly rule the limit means that there are no more dates.
// For another one it would not be known, and the error is passed on.
const endsAtLimit = (frequency: Frequency, error: unknown) =>
  frequency === "MONTHLY" &&
  error instanceof Error &&
  /^Maximum (iterations|candidate)/.test(error.message);

// The shortest period of each frequency. A window of this many periods is well
// below the limit.
const periodDays: Record<Frequency, number> = { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 };
const windowPeriods = 4000;

/** A date as the library writes it. Null after 9999, with a sign and six digits. */
function plainDate(found: { toString(): string } | null | undefined): PlainDate | null {
  const date = found?.toString().split("T")[0];
  return date && /^\d{4}-\d\d-\d\d$/.test(date) ? date : null;
}

/**
 * The dates of the rule from `from` to `to`, both included, in order. The start
 * counts as for `occurrenceFrom`. The library skips ahead to `from`, so a series
 * that began long ago is as quick, and a long range is read in windows. Not so
 * with COUNT: then it counts from the start, at most 999 dates.
 */
export function occurrencesBetween(
  rule: string,
  start: PlainDate,
  from: PlainDate,
  to: PlainDate,
): PlainDate[] {
  const first = from > start ? from : start;
  if (to < first) return [];
  const { expansion, frequency, interval, count } = expansionOf(rule, start);
  const length = windowPeriods * periodDays[frequency] * interval;
  const dates: PlainDate[] = [];
  let low: PlainDate | null = first;
  while (low && low <= to) {
    const end: PlainDate | null = count ? null : addDays(low, length - 1);
    const high: PlainDate = end && end < to ? end : to;
    try {
      for (const found of expansion.between(instant(low), instant(high), true)) {
        const date = plainDate(found);
        if (date) dates.push(date);
      }
    } catch (error) {
      if (!endsAtLimit(frequency, error)) throw error;
      // It never matches again: only the start is left.
      return first === start ? [start] : dates;
    }
    low = addDays(high, 1);
  }
  return dates;
}

/**
 * The first date of the rule on or after `from`, or null if there is none. The
 * start is always the first occurrence, also if it does not match the rule, and
 * COUNT counts it.
 */
export function occurrenceFrom(rule: string, start: PlainDate, from: PlainDate): PlainDate | null {
  const { expansion, frequency } = expansionOf(rule, start);
  try {
    return plainDate(expansion.next(instant(from), true));
  } catch (error) {
    if (endsAtLimit(frequency, error)) return null;
    throw error;
  }
}

/**
 * The due date of the occurrence that follows one with `dueDate`: the first date
 * of the rule after it and not before today. Null after the last one.
 */
export function nextDueDate(series: {
  rule: string;
  start: PlainDate;
  dueDate: PlainDate;
  today: PlainDate;
}): PlainDate | null {
  const after = addDays(series.dueDate, 1);
  if (!after) return null;
  const from = after > series.today ? after : series.today;
  return occurrenceFrom(series.rule, series.start, from);
}

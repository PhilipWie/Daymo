// The only module that uses the recurrence library, so that it can be replaced.
// Dates are plain dates: the library gets them as DATE values and calculates in
// UTC, whatever the time zone of the server. It also turns local times into
// instants.
import { RRuleTemporal } from "rrule-temporal";

import type { PlainDate } from "../format";

import { addDays } from "./dates";
import { formatRule, parseRule } from "./rule";

const compact = (date: PlainDate) => date.replaceAll("-", "");

/**
 * The instant of a local time (`YYYY-MM-DDTHH:MM`) in a time zone. A time that a
 * clock change skips moves forward by the gap, and of one that exists twice it is
 * the first.
 */
export function instantAt(local: string, timeZone: string): Date {
  const start = `${local.replaceAll("-", "").replaceAll(":", "")}00`;
  const expansion = new RRuleTemporal({
    rruleString: `DTSTART;TZID=${timeZone}:${start}\nRRULE:FREQ=DAILY;COUNT=1`,
  });
  return new Date(expansion.options().dtstart!.epochMilliseconds);
}

/**
 * The first date of the rule on or after `from`, or null if there is none. The
 * start is always the first occurrence, also if it does not match the rule, and
 * COUNT counts it.
 */
export function occurrenceFrom(rule: string, start: PlainDate, from: PlainDate): PlainDate | null {
  // Only a rule of the accepted subset gets to the library.
  const parsed = parseRule(rule);
  if (!("rule" in parsed)) throw new Error("Not a supported recurrence rule.");
  const expansion = new RRuleTemporal({
    rruleString: `DTSTART;VALUE=DATE:${compact(start)}\nRRULE:${formatRule(parsed.rule)}`,
    includeDtstart: true,
  });
  let found;
  try {
    found = expansion.next(new Date(`${from}T00:00:00Z`), true);
  } catch (error) {
    // A rule that never matches again, such as day 31 every twelfth month
    // from February, ends at the limit of the library.
    if (error instanceof Error && /^Maximum (iterations|candidate)/.test(error.message)) {
      return null;
    }
    throw error;
  }
  const date = found?.toString().split("T")[0];
  // Later years are written with a sign and six digits.
  return date && /^\d{4}-\d\d-\d\d$/.test(date) ? date : null;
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

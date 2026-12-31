// The only module that uses the recurrence library, so that it can be replaced.
// Dates are plain dates: the library gets them as DATE values and calculates in
// UTC, whatever the time zone of the server.
import { RRuleTemporal } from "rrule-temporal";

import type { PlainDate } from "../format";

import { addDays } from "./dates";
import { formatRule, parseRule } from "./rule";

const compact = (date: PlainDate) => date.replaceAll("-", "");
const instant = (date: PlainDate) => new Date(`${date}T00:00:00Z`);

function expansionOf(rule: string, start: PlainDate) {
  // Only a rule of the accepted subset gets to the library.
  const parsed = parseRule(rule);
  if (!("rule" in parsed)) throw new Error("Not a supported recurrence rule.");
  return new RRuleTemporal({
    rruleString: `DTSTART;VALUE=DATE:${compact(start)}\nRRULE:${formatRule(parsed.rule)}`,
    includeDtstart: true,
  });
}

// A rule that never matches again, such as day 31 every twelfth month from
// February, ends at the limit of the library.
const endsAtLimit = (error: unknown) =>
  error instanceof Error && /^Maximum (iterations|candidate)/.test(error.message);

/** A date as the library writes it. Null after 9999, with a sign and six digits. */
function plainDate(found: { toString(): string } | null | undefined): PlainDate | null {
  const date = found?.toString().split("T")[0];
  return date && /^\d{4}-\d\d-\d\d$/.test(date) ? date : null;
}

/**
 * The dates of the rule from `from` to `to`, both included, in order. The start
 * counts as for `occurrenceFrom`. The library skips ahead to `from`, except
 * with COUNT, which is at most 999, so a series that began long ago is as quick.
 */
export function occurrencesBetween(
  rule: string,
  start: PlainDate,
  from: PlainDate,
  to: PlainDate,
): PlainDate[] {
  const first = from > start ? from : start;
  if (to < first) return [];
  const expansion = expansionOf(rule, start);
  try {
    return expansion
      .between(instant(first), instant(to), true)
      .flatMap((found) => plainDate(found) ?? []);
  } catch (error) {
    if (!endsAtLimit(error)) throw error;
    return first === start ? [start] : [];
  }
}

/**
 * The first date of the rule on or after `from`, or null if there is none. The
 * start is always the first occurrence, also if it does not match the rule, and
 * COUNT counts it.
 */
export function occurrenceFrom(rule: string, start: PlainDate, from: PlainDate): PlainDate | null {
  const expansion = expansionOf(rule, start);
  try {
    return plainDate(expansion.next(instant(from), true));
  } catch (error) {
    if (endsAtLimit(error)) return null;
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

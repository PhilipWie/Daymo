// The days of a series: which there are, what state each has and which one a
// list shows. Pure. Also used by the data conversion, which Node.js runs
// directly, so imports are relative and with `.ts`.
//
// A series is one row. Its dates are those of its rule from `start`, and always
// `dueDate`, its first open date, even if the rule does not give it. Dates in
// `skippedDates` are no part of it any more.
import type { PlainDate } from "./format";
import { addDays, daysBetween, lastDate } from "./recurrence/dates.ts";
import { occurrenceFrom, occurrencesBetween } from "./recurrence/expand.ts";
import { parseRule } from "./recurrence/rule.ts";

export type Series = {
  rule: string;
  /** The date that the rule counts from. */
  start: PlainDate;
  /** The first open date. What lies before it is over. */
  dueDate: PlainDate;
  skippedDates: readonly PlainDate[];
  /** Dates before this day count as completed. */
  doneBefore: PlainDate | null;
  /** The series itself is completed: nothing of it is open. */
  completed?: boolean;
  /** The days after its first one that a date of several whole days takes. */
  spanDays?: number;
};

export type DateState =
  /** Today or later, and not ticked. */
  | "open"
  /** Before today, and not ticked. */
  | "missed"
  | "done";

export type SeriesDate = {
  date: PlainDate;
  state: DateState;
  /** Missed, and not before the first open date: it is still to be done. */
  overdue: boolean;
};

/** False for a rule that only something outside the services can have written. */
export const isCalculable = (rule: string) => "rule" in parseRule(rule);

/** The dates of the rule from `from` to `to`, and the first open date. */
function dates(series: Series, from: PlainDate, to: PlainDate): PlainDate[] {
  const { rule, start, dueDate } = series;
  const found = isCalculable(rule) ? occurrencesBetween(rule, start, from, to) : [];
  if (dueDate >= from && dueDate <= to && !found.includes(dueDate)) {
    return [...found, dueDate].sort();
  }
  return found;
}

/** Whether the date belongs to the series, also if it is skipped. */
export const isDateOfSeries = (series: Series, date: PlainDate) =>
  dates(series, date, date).length > 0;

const later = (date: PlainDate, days: number) => addDays(date, days) ?? lastDate;

/** The last day of the occurrence on `date`. */
const endOf = ({ spanDays = 0 }: Series, date: PlainDate) =>
  spanDays ? later(date, spanDays) : date;

/** The first date whose occurrence has not ended before `day`. */
export const runningFrom = ({ spanDays = 0 }: Series, day: PlainDate) =>
  (spanDays ? addDays(day, -spanDays) : day) ?? day;

/** Counts as completed by `doneBefore`: it ended before that day. */
export const isDone = (series: Series, date: PlainDate) =>
  !!series.doneBefore && endOf(series, date) < series.doneBefore;

/**
 * The dates from `from` to `to`, both included, that are part of the series. Of a
 * completed series those that are done, and those missed before its last one.
 */
export function datesIn(
  series: Series,
  from: PlainDate,
  to: PlainDate,
  today: PlainDate,
): SeriesDate[] {
  const skipped = new Set(series.skippedDates);
  return dates(series, from, to).flatMap((date): SeriesDate[] => {
    if (skipped.has(date)) return [];
    const done = isDone(series, date) || (!!series.completed && date === series.dueDate);
    if (done) return [{ date, state: "done", overdue: false }];
    const missed = endOf(series, date) < today;
    if (series.completed) {
      if (!missed || date > series.dueDate) return [];
      return [{ date, state: "missed", overdue: false }];
    }
    return [
      { date, state: missed ? "missed" : "open", overdue: missed && date >= series.dueDate },
    ];
  });
}

const firstWindow = 62;

/** The first date from `from` on that is not skipped, or null if there is none. */
export function nextDate(series: Series, from: PlainDate | null): PlainDate | null {
  if (!from) return null;
  const skipped = new Set(series.skippedDates);
  const due = series.dueDate >= from && !skipped.has(series.dueDate) ? series.dueDate : null;
  if (!isCalculable(series.rule)) return due;
  const found = (() => {
    // Nearly always the first one will do.
    const first = occurrenceFrom(series.rule, series.start, from);
    if (!first || !skipped.has(first)) return first;
    let low = addDays(first, 1);
    for (let days = firstWindow; low; days *= 2) {
      const high = addDays(low, days) ?? lastDate;
      const open = occurrencesBetween(series.rule, series.start, low, high).find(
        (date) => !skipped.has(date),
      );
      if (open) return open;
      // A series that ends has no further date: ask once instead of walking on.
      if (high === lastDate || !occurrenceFrom(series.rule, series.start, high)) return null;
      low = addDays(high, 1);
    }
    return null;
  })();
  return due && (!found || due < found) ? due : found;
}

/** The latest date from `from` to `to` that `wanted` takes. Read backwards. */
export function latestDate(
  series: Series,
  from: PlainDate,
  to: PlainDate,
  wanted: (date: PlainDate) => boolean = () => true,
): PlainDate | null {
  for (let days = firstWindow, high = to; high >= from; days *= 2) {
    const reach = daysBetween(from, high);
    const low = reach > days ? addDays(high, -days)! : from;
    const found = dates(series, low, high).findLast(wanted);
    if (found) return found;
    if (low === from) break;
    high = addDays(low, -1)!;
  }
  return null;
}

/** The latest date that has ended before today and is still to be done. */
export function lastMissed(series: Series, today: PlainDate): PlainDate | null {
  if (series.completed) return null;
  const yesterday = addDays(runningFrom(series, today), -1);
  if (!yesterday) return null;
  const { dueDate, doneBefore } = series;
  const done = doneBefore && runningFrom(series, doneBefore);
  const from = done && done > dueDate ? done : dueDate;
  const skipped = new Set(series.skippedDates);
  return latestDate(series, from, yesterday, (date) => !skipped.has(date));
}

/** The one date that a list shows: the last missed one, else the next one. */
export function shownDate(series: Series, today: PlainDate): PlainDate {
  const running = runningFrom(series, today);
  const from = running > series.dueDate ? running : series.dueDate;
  return lastMissed(series, today) ?? nextDate(series, from) ?? series.dueDate;
}

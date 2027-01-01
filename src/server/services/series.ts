// The occurrences of a repeating event and what differs in single ones. Without
// database access.
import { timedInstants } from "../../lib/event-time";
import type { PlainDate } from "../../lib/format";
import { addDays, daysBetween, lastDate } from "../../lib/recurrence/dates";
import { occurrencesBetween } from "../../lib/recurrence/expand";
import { parseRule } from "../../lib/recurrence/rule";
import { knownZone, localTimeAt } from "../../lib/time-zone";

import type { CalendarEvent } from "./records";

/** An event may have this many changed or cancelled occurrences. */
export const maxExceptions = 500;
/** The characters of title and notes over all changed dates of one event. */
export const maxExceptionText = 200_000;
/** A series may have this many completed occurrences. */
export const maxCompletions = 5000;
/** How many days after its first one an occurrence of a series may end. */
export const maxSeriesSpanDays = 31;

/** Times of one of the two forms, with points in time as ISO 8601 strings. */
export type ExceptionTimes =
  | { allDay: false; startsAt: string; endsAt: string; timezone: string }
  | { allDay: true; startDate: PlainDate; endDate: PlainDate };

/** A cancelled occurrence, or what differs in a changed one. */
export type EventException =
  | { cancelled: true }
  | ({ cancelled?: false; title?: string; notes?: string } & Partial<ExceptionTimes>);

/** By the date of the occurrence in the series. */
export type EventExceptions = Record<PlainDate, EventException>;

/** When each completed occurrence of a series was completed, by its date. */
export type EventCompletions = Record<PlainDate, string>;

export type EventTimes = {
  allDay: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string | null;
  startDate: PlainDate | null;
  endDate: PlainDate | null;
};

/** As in an event or its snapshot, where points in time are strings. */
type AnyTimes = Omit<EventTimes, "startsAt" | "endsAt"> & {
  startsAt: Date | string | null;
  endsAt: Date | string | null;
};

/**
 * The event with zones that this server knows: an unknown one, of the event or of
 * a changed date, reads as `userZone`. The same object if all are known. What is
 * stored does not change by this.
 */
export function inKnownZones<E extends { timezone: string | null; exceptions?: EventExceptions }>(
  event: E,
  userZone: string,
): E {
  const unknown = (zone: string) => knownZone(zone, userZone) !== zone;
  const exceptions = Object.entries(event.exceptions ?? {});
  const own = !!event.timezone && unknown(event.timezone);
  const inDates = exceptions.some(
    ([, one]) => "timezone" in one && !!one.timezone && unknown(one.timezone),
  );
  if (!own && !inDates) return event;
  return {
    ...event,
    ...(own && { timezone: knownZone(event.timezone!, userZone) }),
    ...(inDates && {
      exceptions: Object.fromEntries(
        exceptions.map(([date, one]) => [
          date,
          "timezone" in one && one.timezone
            ? { ...one, timezone: knownZone(one.timezone, userZone) }
            : one,
        ]),
      ),
    }),
  };
}

/** The date that a series counts from: that of its start in its own zone. */
export function seriesStart(event: AnyTimes): PlainDate {
  if (event.allDay) return event.startDate!;
  return localTimeAt(new Date(event.startsAt!), knownZone(event.timezone!)).slice(0, 10);
}

/** The days from the first day of an occurrence to its last one. */
export function spanDays(event: AnyTimes): number {
  if (event.allDay) return daysBetween(event.startDate!, event.endDate!);
  const zone = knownZone(event.timezone!);
  const day = (at: Date | string) => localTimeAt(new Date(at), zone).slice(0, 10);
  return daysBetween(day(event.startsAt!), day(event.endsAt!));
}

/**
 * Says the times of the occurrence on a date of the series. A timed one is at the
 * same local times as the first one and as long as they say.
 */
export function occurrenceTimes(event: EventTimes): (date: PlainDate) => EventTimes {
  const first = seriesStart(event);
  const span = spanDays(event);
  const later = (date: PlainDate, days: number) => addDays(date, days) ?? lastDate;
  if (event.allDay) {
    return (date) => ({ ...timesOfEvent(event), startDate: date, endDate: later(date, span) });
  }
  const zone = knownZone(event.timezone!);
  const from = localTimeAt(event.startsAt!, zone).slice(10);
  const to = localTimeAt(event.endsAt!, zone).slice(10);
  const length = event.endsAt!.getTime() - event.startsAt!.getTime();
  return (date) => {
    // The first one as it is: it may be in the second of a doubled hour.
    if (date === first) return timesOfEvent(event);
    const given = { start: `${date}${from}`, end: `${later(date, span)}${to}` };
    let instants = timedInstants(given, null, zone);
    if (!instants) {
      // The first one ends at an earlier local time than it starts, in an hour
      // that exists twice. Elsewhere it is as long in real time.
      const { startsAt } = timedInstants({ start: given.start, end: given.start }, null, zone)!;
      instants = { startsAt, endsAt: new Date(startsAt.getTime() + length) };
    }
    return { ...timesOfEvent(event), ...instants };
  };
}

export function timesOfEvent(event: EventTimes): EventTimes {
  const { allDay, startsAt, endsAt, timezone, startDate, endDate } = event;
  return { allDay, startsAt, endsAt, timezone, startDate, endDate };
}

export const exceptionTimes = (times: EventTimes): ExceptionTimes =>
  times.allDay
    ? { allDay: true, startDate: times.startDate!, endDate: times.endDate! }
    : {
        allDay: false,
        startsAt: times.startsAt!.toISOString(),
        endsAt: times.endsAt!.toISOString(),
        timezone: times.timezone!,
      };

/** The times that an exception gives, or null if it has those of the series. */
export function overriddenTimes(exception: EventException | undefined): EventTimes | null {
  if (!exception || exception.cancelled || exception.allDay === undefined) return null;
  const none = { startsAt: null, endsAt: null, timezone: null, startDate: null, endDate: null };
  const times = exception as ExceptionTimes;
  return times.allDay
    ? { ...none, allDay: true, startDate: times.startDate, endDate: times.endDate }
    : {
        ...none,
        allDay: false,
        startsAt: new Date(times.startsAt),
        endsAt: new Date(times.endsAt),
        timezone: times.timezone,
      };
}

export const exceptionText = (exceptions: EventExceptions) =>
  Object.values(exceptions).reduce(
    (sum, one) => (one.cancelled ? sum : sum + (one.title?.length ?? 0) + (one.notes?.length ?? 0)),
    0,
  );

export const isOccurrence = (rule: string, start: PlainDate, date: PlainDate) =>
  occurrencesBetween(rule, start, date, date).length > 0;

/** The dates of the exceptions that are no occurrence of the series, in order. */
export function datesWithoutOccurrence(
  rule: string,
  start: PlainDate,
  /** Or anything else that is named by the date of an occurrence. */
  exceptions: Record<PlainDate, unknown>,
): PlainDate[] {
  const dates = Object.keys(exceptions).sort();
  if (dates.length === 0) return [];
  const parsed = parseRule(rule);
  const counted = "rule" in parsed && parsed.rule.count !== null;
  // With COUNT the dates are counted from the start in any case: one expansion.
  // Otherwise only around the dates, which may lie centuries apart.
  const found = new Set<PlainDate>();
  for (let index = 0; index < dates.length; ) {
    const from = dates[index]!;
    while (index < dates.length && (counted || daysBetween(from, dates[index]!) <= windowDays)) {
      index += 1;
    }
    for (const date of occurrencesBetween(rule, start, from, dates[index - 1]!)) found.add(date);
  }
  return dates.filter((date) => !found.has(date));
}

const windowDays = 62;

/**
 * What is completed in an event as it is about to be. A single event is the first
 * occurrence of a series, and the occurrence on the start date becomes the event
 * when the repetition ends. A date without an occurrence, and a cancelled one,
 * has no completion.
 */
export function settledCompletions({
  recurrenceRule,
  start,
  exceptions,
  completedAt,
  completions,
}: {
  recurrenceRule: string | null;
  start: PlainDate;
  exceptions: EventExceptions;
  completedAt: string | null;
  completions: EventCompletions;
}): { completedAt: string | null; completions: EventCompletions } {
  if (!recurrenceRule) {
    return { completedAt: completedAt ?? completions[start] ?? null, completions: {} };
  }
  const all = completedAt ? { [start]: completedAt, ...completions } : completions;
  const lost = new Set(datesWithoutOccurrence(recurrenceRule, start, all));
  const kept = Object.entries(all).filter(
    ([date]) => !lost.has(date) && !exceptions[date]?.cancelled,
  );
  return { completedAt: null, completions: Object.fromEntries(kept) };
}

// Ranges end with the year 2999, so what is later need not be known.
const horizon = "3001-12-31";

/** The value of `events.recurrence_last_day`. */
export function seriesLastDay(event: AnyTimes & { recurrenceRule?: string | null }) {
  if (!event.recurrenceRule) return null;
  const parsed = parseRule(event.recurrenceRule);
  if (!("rule" in parsed)) return null;
  const { until, count } = parsed.rule;
  if (!until && !count) return null;
  // The zone that will read it is not known here, so the series gets an open end.
  if (!event.allDay && knownZone(event.timezone!) !== event.timezone) return null;
  const start = seriesStart(event);
  let last = until;
  if (!last) last = occurrencesBetween(event.recurrenceRule, start, start, horizon).at(-1) ?? start;
  // The start is an occurrence, also after UNTIL.
  return addDays(last > start ? last : start, spanDays(event)) ?? lastDate;
}

/** One occurrence of a series. Null if it was cancelled, or there is none on this date. */
export function occurrenceOf(series: CalendarEvent, date: PlainDate) {
  const { exceptions, completions, ...event } = series;
  const exception = exceptions[date];
  const { recurrenceRule } = event;
  if (!recurrenceRule || exception?.cancelled) return null;
  if (!isOccurrence(recurrenceRule, seriesStart(event), date)) return null;
  return {
    ...event,
    ...(overriddenTimes(exception) ?? occurrenceTimes(event)(date)),
    title: exception?.title ?? event.title,
    notes: exception?.notes ?? event.notes,
    completedAt: completions[date] ? new Date(completions[date]) : null,
    occurrenceDate: date,
    changed: !!exception,
  };
}

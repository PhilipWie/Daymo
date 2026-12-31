// When an event is, in words. Imported by server and client code.
import { instantOf, today } from "./due-date";
import { formatDateTime, formatPlainDate, formatTime, type PlainDate } from "./format";
import type { Locale } from "./locale";
import { localTimeAt } from "./time-zone";

/** The times of an event: two points in time, or whole days with the last one included. */
export type EventWhen =
  | { allDay: false; startsAt: Date; endsAt: Date }
  | { allDay: true; startDate: PlainDate; endDate: PlainDate };

/**
 * Says when an event is, as seen in the display zone `timeZone`. An all-day event
 * has its days in every zone. An end at midnight belongs to the next day.
 */
export function eventTimeText(
  when: EventWhen,
  { locale, timeZone }: { locale: Locale; timeZone: string },
): string {
  if (when.allDay) {
    const first = formatPlainDate(when.startDate, { locale });
    if (when.endDate === when.startDate) return first;
    return `${first} – ${formatPlainDate(when.endDate, { locale })}`;
  }
  const { startsAt, endsAt } = when;
  const settings = { locale, timeZone };
  const sameDay = today(startsAt, timeZone) === today(endsAt, timeZone);
  const end = sameDay ? formatTime(endsAt, settings) : formatDateTime(endsAt, settings);
  return `${formatDateTime(startsAt, settings)} – ${end}`;
}

/**
 * The two points in time of a timed event from local times, `YYYY-MM-DDTHH:MM`
 * in `timeZone`. A time that is not given, or that the event has already, keeps
 * its instant: it may be the second of an hour that exists twice. A new event
 * has to give both. Null if it would end before it starts. The server saves and
 * the browser shows by this.
 */
export function timedInstants(
  given: { start?: string; end?: string },
  present: { startsAt: Date; endsAt: Date } | null,
  timeZone: string,
): { startsAt: Date; endsAt: Date } | null {
  const at = (local: string | undefined, instant: Date | undefined) => {
    if (local === undefined) return instant!;
    if (instant && localTimeAt(instant, timeZone) === local) return instant;
    return instantOf(local.slice(0, 10), local.slice(11), timeZone);
  };
  const startsAt = at(given.start, present?.startsAt);
  const endsAt = at(given.end, present?.endsAt);
  if (endsAt >= startsAt) return { startsAt, endsAt };
  // A clock change can turn around two local times that are in order. The event
  // is then as long as they say.
  const local = (text: string | undefined, instant: Date) =>
    Date.parse(`${text ?? localTimeAt(instant, timeZone)}Z`);
  const length = local(given.end, endsAt) - local(given.start, startsAt);
  return length < 0 ? null : { startsAt, endsAt: new Date(startsAt.getTime() + length) };
}

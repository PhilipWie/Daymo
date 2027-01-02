// When an event is, in words. Imported by server and client code.
import { today } from "./due-date";
import { formatDateTime, formatPlainDate, formatTime, type PlainDate } from "./format";
import type { Locale } from "./locale";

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

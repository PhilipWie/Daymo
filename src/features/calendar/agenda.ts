// The days as lists in order, for screen readers and for the phone.
import { eventTimeText } from "@/lib/event-time";
import { formatTime, type PlainDate } from "@/lib/format";
import type { Locale } from "@/lib/locale";

import { dayItems, type DayItem } from "./rows";
import type { EntryView } from "./types";

type Settings = { locale: Locale; timeZone: string };

/** `time` is null for whole days. */
export type AgendaItem = DayItem & { time: string | null };

function timeOf({ event, continuesBefore, continuesAfter }: DayItem, settings: Settings) {
  if (event.allDay) return null;
  const startsAt = new Date(event.startsAt);
  const endsAt = new Date(event.endsAt);
  // Over more than this day: with the dates.
  if (continuesBefore || continuesAfter) {
    return eventTimeText({ allDay: false, startsAt, endsAt }, settings);
  }
  // Without a length, only the start.
  const start = formatTime(startsAt, settings);
  return event.task.estimateMinutes ? `${start} – ${formatTime(endsAt, settings)}` : start;
}

/** Whole days first, then by time. */
export function agendaDays(
  events: EntryView[],
  days: PlainDate[],
  settings: Settings,
): { date: PlainDate; items: AgendaItem[] }[] {
  return dayItems(events, days, settings.timeZone).map(({ date, items }) => ({
    date,
    items: items.map((item) => ({ ...item, time: timeOf(item, settings) })),
  }));
}

// The days as lists in order, for screen readers and for the phone.
import { eventTimeText } from "@/lib/event-time";
import { formatPlainTime, formatTime, type PlainDate } from "@/lib/format";
import type { Locale } from "@/lib/locale";

import { dayItems, type DayItem } from "./rows";
import type { DueTaskView, EventView } from "./types";

type Settings = { locale: Locale; timeZone: string };

/** `time` is null for all-day events and for tasks without a due time. */
export type AgendaItem = DayItem & { time: string | null };

function timeOf(item: DayItem, settings: Settings): string | null {
  if (item.kind === "task") {
    return item.task.dueTime ? formatPlainTime(item.task.dueTime, settings) : null;
  }
  const { event, continuesBefore, continuesAfter } = item;
  if (event.allDay) return null;
  const startsAt = new Date(event.startsAt);
  const endsAt = new Date(event.endsAt);
  // Over more than this day: with the dates.
  if (continuesBefore || continuesAfter) {
    return eventTimeText({ allDay: false, startsAt, endsAt }, settings);
  }
  const start = formatTime(startsAt, settings);
  return event.startsAt === event.endsAt ? start : `${start} – ${formatTime(endsAt, settings)}`;
}

/** All-day first, then by time, then the tasks. */
export function agendaDays(
  events: EventView[],
  tasks: DueTaskView[],
  days: PlainDate[],
  settings: Settings,
): { date: PlainDate; items: AgendaItem[] }[] {
  return dayItems(events, tasks, days, settings.timeZone).map(({ date, items }) => ({
    date,
    items: items.map((item) => ({ ...item, time: timeOf(item, settings) })),
  }));
}

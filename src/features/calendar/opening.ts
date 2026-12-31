// The hour that the time axis is scrolled to when it opens.
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";

import type { NewAt } from "./draft";
import { layoutDay } from "./layout";
import type { CalendarView, EventView } from "./types";

const usualHour = 7;

/**
 * One hour before now if today is among the days, else one hour before the
 * earliest time of day at which an event of these days starts, else 07:00.
 */
export function openingHour(
  events: EventView[],
  days: PlainDate[],
  timeZone: string,
  now: Date,
): number {
  const local = localTimeAt(now, timeZone);
  if (days.includes(local.slice(0, 10))) return Math.max(Number(local.slice(11, 13)) - 1, 0);
  // Not the rest of an event of the day before, which starts at 0.
  const starts = days.flatMap((day) =>
    layoutDay(events, day, timeZone)
      .filter((piece) => !piece.continuesBefore)
      .map((piece) => piece.start),
  );
  if (starts.length === 0) return usualHour;
  return Math.max(Math.floor(Math.min(...starts) / 60) - 1, 0);
}

/**
 * The start of an event from the "New entry" button. For today it is "now".
 * Another chosen day is all day in the month, and starts at 09:00 else.
 */
export function newEventAt(
  view: CalendarView | null,
  date: PlainDate,
  today: PlainDate,
  /** The address has no date, so it means today. */
  followsToday: boolean,
): NewAt {
  if (date === today || followsToday) return "now";
  return view === "month" ? { day: date } : { day: date, minute: 9 * 60 };
}

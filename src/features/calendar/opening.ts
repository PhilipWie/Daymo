// The hour that the time axis is scrolled to when it opens, and where a new task
// of the calendar starts.
import type { Draft } from "@/features/tasks/draft";
import { today as todayIn } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { addDays } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

import { layoutDay } from "./layout";
import type { CalendarView, EntryView } from "./types";

const usualHour = 7;
/** The length of a new task with a time, if none was marked. */
const usualMinutes = "60";

/**
 * One hour before now if today is among the days, else one hour before the
 * earliest time of day at which an entry of these days starts, else 07:00.
 */
export function openingHour(
  events: EntryView[],
  days: PlainDate[],
  timeZone: string,
  now: Date,
): number {
  const local = localTimeAt(now, timeZone);
  if (days.includes(local.slice(0, 10))) return Math.max(Number(local.slice(11, 13)) - 1, 0);
  // Not the rest of an entry of the day before, which starts at 0.
  const starts = days.flatMap((day) =>
    layoutDay(events, day, timeZone)
      .filter((piece) => !piece.continuesBefore)
      .map((piece) => piece.start),
  );
  if (starts.length === 0) return usualHour;
  return Math.max(Math.floor(Math.min(...starts) / 60) - 1, 0);
}

/** A day without a time, a time of a day with the marked length, or the next hour. */
export type NewAt = { day: PlainDate; minute?: number; minutes?: number } | "now";

/**
 * The start of a task from the "New entry" button. For today it is "now".
 * Another chosen day has no time in the month, and starts at 09:00 else.
 */
export function newEntryAt(
  view: CalendarView | null,
  date: PlainDate,
  today: PlainDate,
  /** The address has no date, so it means today. */
  followsToday: boolean,
): NewAt {
  if (date === today || followsToday) return "now";
  return view === "month" ? { day: date } : { day: date, minute: 9 * 60 };
}

/** What the form of a new task starts with. */
export function newTaskAt(at: NewAt, timeZone: string, now = new Date()): Partial<Draft> {
  if (at === "now") {
    const hour = Number(localTimeAt(now, timeZone).slice(11, 13)) + 1;
    const day = todayIn(now, timeZone);
    return {
      dueDate: hour > 23 ? addDays(day, 1)! : day,
      dueTime: `${String(hour % 24).padStart(2, "0")}:00`,
      estimateMinutes: usualMinutes,
    };
  }
  const { day, minute, minutes } = at;
  if (minute === undefined) return { dueDate: day };
  const two = (value: number) => String(value).padStart(2, "0");
  return {
    dueDate: day,
    dueTime: `${two(Math.floor(minute / 60))}:${two(minute % 60)}`,
    estimateMinutes: minutes ? String(minutes) : usualMinutes,
  };
}

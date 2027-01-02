// "Today" and "overdue", computed from a point in time and the user's time zone.
// Never from the time zone of the server or the browser.
import type { PlainDate } from "./format";
import { defaultTimeZone, zoneFormats } from "./time-zone.ts";

const seconds = zoneFormats({
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** The wall clock of a point in time in a time zone. */
function wallClock(instant: number, timeZone: string): number {
  const parts = seconds(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((found) => found.type === type)!.value);
  // As if it were UTC, so that it can be compared and subtracted.
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
}

/** Whether this browser or server knows the time zone. */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The date on which the instant falls in the time zone. A stored name that this
 * runtime does not know means the default zone, so that nothing fails on it.
 */
export function today(instant: Date, timeZone: string): PlainDate {
  const zone = isKnownTimeZone(timeZone) ? timeZone : defaultTimeZone;
  return new Date(wallClock(instant.getTime(), zone)).toISOString().slice(0, 10);
}

const DAY = 86_400_000;

/**
 * The point in time of a date and time of day in a time zone, as RFC 5545 reads
 * it: a time that occurs twice is the first one, a skipped time moves forward by
 * the length of the gap.
 */
export function instantOf(date: PlainDate, time: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  const offset = (instant: number) => wallClock(instant, timeZone) - instant;
  // The offsets before and after a change that can be near.
  const before = offset(wall - DAY);
  const after = offset(wall + DAY);
  const matching = [wall - before, wall - after].filter(
    (instant) => instant + offset(instant) === wall,
  );
  return new Date(matching.length > 0 ? Math.min(...matching) : wall - before);
}

/**
 * A task with a due time is overdue once that time has passed, one with only a
 * date from the next day on, or from the day after its last one. In an unknown time zone nothing is marked, rather
 * than by the wrong day.
 */
export function isOverdue(
  due: { dueDate: PlainDate | null; dueTime: string | null; lastDate?: PlainDate | null },
  now: Date,
  timeZone: string,
): boolean {
  if (!due.dueDate || !isKnownTimeZone(timeZone)) return false;
  if (!due.dueTime) return (due.lastDate ?? due.dueDate) < today(now, timeZone);
  return instantOf(due.dueDate, due.dueTime, timeZone).getTime() < now.getTime();
}

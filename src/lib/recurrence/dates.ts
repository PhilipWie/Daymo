// Arithmetic on plain dates (`YYYY-MM-DD`). It works in UTC only, so the time
// zone of the server never matters.
import type { PlainDate } from "../format";

export const lastDate: PlainDate = "9999-12-31";

const DAY = 86_400_000;
const dayNumber = (date: PlainDate) => Date.parse(`${date}T00:00:00Z`) / DAY;
const lastDay = dayNumber(lastDate);

/** Null beyond the year 9999, which the input schemas do not accept either. */
export function addDays(date: PlainDate, days: number): PlainDate | null {
  const day = dayNumber(date) + days;
  return day > lastDay ? null : new Date(day * DAY).toISOString().slice(0, 10);
}

export const daysBetween = (from: PlainDate, to: PlainDate) => dayNumber(to) - dayNumber(from);

/** 1 is Monday, 7 is Sunday. */
export const isoWeekday = (date: PlainDate) => new Date(dayNumber(date) * DAY).getUTCDay() || 7;

/** The last day that a task on the calendar reaches. */
export function lastDayOf(task: {
  date: PlainDate;
  lastDate: PlainDate | null;
  /** `HH:MM`, with or without seconds. */
  dueTime: string | null;
  estimateMinutes: number | null;
}): PlainDate {
  if (task.lastDate) return task.lastDate;
  if (!task.dueTime || !task.estimateMinutes) return task.date;
  const [hours, minutes] = task.dueTime.split(":").map(Number) as [number, number];
  // One that ends at midnight does not reach into the next day.
  const days = Math.floor((hours * 60 + minutes + task.estimateMinutes - 1) / 1440);
  return addDays(task.date, days) ?? lastDate;
}

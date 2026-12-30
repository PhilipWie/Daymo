// Arithmetic on plain dates (`YYYY-MM-DD`). It works in UTC only, so the time
// zone of the server never matters.
import type { PlainDate } from "../format";
import { defaultTimeZone } from "../time-zone";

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

/** The date on which the instant falls in the time zone. */
export function dateIn(instant: Date, timeZone: string): PlainDate {
  let format: Intl.DateTimeFormat;
  const options = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  try {
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    // A stored name that this runtime does not know must not block completing.
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: defaultTimeZone });
  }
  const parts = Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${parts.year!.padStart(4, "0")}-${parts.month}-${parts.day}`;
}

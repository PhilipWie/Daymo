// Calendar arithmetic on whole days. A day is counted from 1970-01-01, so that
// no calculation depends on a clock or on the length of a day.

const millisecondsPerDay = 86_400_000;

export type CalendarDate = { year: number; month: number; day: number };

/** The current date and the seconds since midnight, as a clock on the wall shows them. */
export type WallClock = { today: number; seconds: number };

export function toDayNumber({ year, month, day }: CalendarDate): number {
  // `Date.UTC` would read the years 0 to 99 as 1900 to 1999.
  return new Date(0).setUTCFullYear(year, month - 1, day) / millisecondsPerDay;
}

export function fromDayNumber(dayNumber: number): CalendarDate {
  const date = new Date(dayNumber * millisecondsPerDay);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The day number, or `null` if there is no such date. */
export function validDay(year: number, month: number, day: number): number | null {
  const dayNumber = toDayNumber({ year, month, day });
  const found = fromDayNumber(dayNumber);
  return found.month === month && found.day === day ? dayNumber : null;
}

export function formatDay(dayNumber: number): string {
  const { year, month, day } = fromDayNumber(dayNumber);
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** 0 is Monday and 6 is Sunday. */
export function weekdayOf(dayNumber: number): number {
  return (((dayNumber + 3) % 7) + 7) % 7;
}

/** The same day of a later month, or the last day of that month if it is shorter. */
export function addMonths(dayNumber: number, months: number): number {
  const { year, month, day } = fromDayNumber(dayNumber);
  const first = toDayNumber({ year, month: month + months, day: 1 });
  const next = toDayNumber({ year, month: month + months + 1, day: 1 });
  return first + Math.min(day, next - first) - 1;
}

// Creating a formatter is slow, and the parser runs on every key press.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    // Only numbers are read from the parts, so the locale does not matter. The
    // calendar, digits and hour cycle are fixed, so that no engine picks others.
    formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Throws a `RangeError` for an unknown time zone or an invalid instant. */
export function wallClock(instant: Date, timeZone: string): WallClock {
  const values: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    values[part.type] = Number(part.value);
  }
  const { year = 1970, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = values;
  return {
    today: toDayNumber({ year, month, day }),
    seconds: (hour % 24) * 3600 + minute * 60 + second,
  };
}

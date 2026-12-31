// Every function takes the locale and, for points in time, the IANA time zone.
// Nothing here may fall back to the time zone or language of the server or browser.
// This is the only way to format: lint forbids the next-intl formatter, and the
// message test forbids ICU date, time and number arguments, which would format
// English the US way.
import { z } from "zod";

import type { Locale } from "./locale";

/** A calendar date without time or time zone, such as a due date: `YYYY-MM-DD`. */
export type PlainDate = string;

// British English, for a 24-hour clock and the day before the month.
const formatLocales: Record<Locale, string> = { de: "de-DE", en: "en-GB" };

type DateTimeOptions = Omit<Intl.DateTimeFormatOptions, "timeZone">;

type InstantSettings = { locale: Locale; timeZone: string; options?: DateTimeOptions };

function formatInstant(
  instant: Date,
  { locale, timeZone, options }: InstantSettings,
  defaults: DateTimeOptions,
): string {
  return new Intl.DateTimeFormat(formatLocales[locale], { ...(options ?? defaults), timeZone }).format(instant);
}

/** The date on which a point in time falls in the given time zone. */
export function formatDate(instant: Date, settings: InstantSettings): string {
  return formatInstant(instant, settings, { dateStyle: "medium" });
}

export function formatTime(instant: Date, settings: InstantSettings): string {
  return formatInstant(instant, settings, { timeStyle: "short" });
}

export function formatDateTime(instant: Date, settings: InstantSettings): string {
  return formatInstant(instant, settings, { dateStyle: "medium", timeStyle: "short" });
}

/** Formats a time of day without a date, such as a due time: `HH:MM`. */
export function formatPlainTime(time: string, { locale }: { locale: Locale }): string {
  const instant = new Date(`1970-01-01T${time.slice(0, 5)}:00Z`);
  return formatTime(instant, { locale, timeZone: "UTC" });
}

/** Formats a plain date. It takes no time zone, because the day must never shift. */
export function formatPlainDate(
  date: PlainDate,
  { locale, options }: { locale: Locale; options?: DateTimeOptions },
): string {
  // A plain date parses as midnight UTC, so it has to be formatted in UTC too.
  const midnight = new Date(z.iso.date().parse(date));
  return new Intl.DateTimeFormat(formatLocales[locale], {
    ...(options ?? { dateStyle: "medium" }),
    timeZone: "UTC",
  }).format(midnight);
}

export function formatNumber(
  value: number,
  { locale, options }: { locale: Locale; options?: Intl.NumberFormatOptions },
): string {
  return new Intl.NumberFormat(formatLocales[locale], options).format(value);
}

/** The names of ISO weekdays (1 is Monday) as a list, such as "Monday and Friday". */
export function formatWeekdays(weekdays: number[], { locale }: { locale: Locale }): string {
  const name = new Intl.DateTimeFormat(formatLocales[locale], { weekday: "long", timeZone: "UTC" });
  // 1 January 2024 was a Monday.
  const names = weekdays.map((day) => name.format(Date.UTC(2024, 0, day)));
  return new Intl.ListFormat(formatLocales[locale], { type: "conjunction" }).format(names);
}

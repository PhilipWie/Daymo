// The view and the date of the calendar in the address, and the days they mean.
import { z } from "zod";

import { eventYears } from "@/lib/event-input";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween, isoWeekday } from "@/lib/recurrence/dates";

import type { CalendarView } from "./types";

export const calendarPath = "/calendar";

/** The first and the last day that the services read. */
const firstDay: PlainDate = `${eventYears.first}-01-01`;
const lastDay: PlainDate = `${eventYears.last}-12-31`;

const within = (date: PlainDate) =>
  date < firstDay ? firstDay : date > lastDay ? lastDay : date;

export type CalendarAddress = {
  /** Null if none is given: a phone shows the day, a wide screen the week. */
  view: CalendarView | null;
  date: PlainDate;
};

const views: CalendarView[] = ["day", "3days", "week", "month"];

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

function single(params: Params, name: string): string | undefined {
  const value = params instanceof URLSearchParams ? params.getAll(name) : params[name];
  if (!Array.isArray(value)) return value;
  return value.length === 1 ? value[0] : undefined;
}

/** Never fails. What cannot be used means no view, and `today`. */
export function parseAddress(params: Params, today: PlainDate): CalendarAddress {
  const view = single(params, "view");
  const { data: date } = z.iso.date().safeParse(single(params, "date"));
  return {
    view: views.find((each) => each === view) ?? null,
    // Plain dates of four digits compare as text.
    date: date !== undefined && date >= firstDay && date <= lastDay ? date : today,
  };
}

/** Without a date, the address means today, whenever it is opened. */
export function calendarAddress({ view, date }: { view: CalendarView | null; date?: PlainDate }) {
  const params = new URLSearchParams();
  if (view) params.set("view", view);
  if (date) params.set("date", date);
  const query = params.toString();
  return query ? `${calendarPath}?${query}` : calendarPath;
}

// Only near the years 1900 to 2999, far from where `addDays` gives up.
const plus = (date: PlainDate, days: number) => addDays(date, days)!;

export const weekStart = (date: PlainDate) => plus(date, 1 - isoWeekday(date));

/** The first day of the month that is `months` after that of the date. */
function monthStart(date: PlainDate, months = 0): PlainDate {
  const month = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = String(Math.floor(month / 12)).padStart(4, "0");
  return `${year}-${String((month % 12) + 1).padStart(2, "0")}-01`;
}

const range = (first: PlainDate, count: number) =>
  Array.from({ length: count }, (_, index) => plus(first, index));

/**
 * The days that a view shows, in order. A week starts on Monday, and a month is
 * the 4 to 6 whole weeks that have its days.
 */
export function viewDays(view: CalendarView, date: PlainDate): PlainDate[] {
  if (view === "day") return [date];
  // From the chosen day on, not from a Monday.
  if (view === "3days") return range(date, 3);
  if (view === "week") return range(weekStart(date), 7);
  const first = weekStart(monthStart(date));
  const last = plus(weekStart(plus(monthStart(date, 1), -1)), 6);
  return range(first, daysBetween(first, last) + 1);
}

/**
 * The days to read for an address. Without a view it is the week, which has the
 * day that a phone shows. Cut to the years that can be read.
 */
export function loadRange({ view, date }: CalendarAddress): { from: PlainDate; to: PlainDate } {
  const days = viewDays(view ?? "week", date);
  return { from: within(days[0]!), to: within(days.at(-1)!) };
}

const stepDays = { day: 1, "3days": 3, week: 7 };

/** The date one day, three days, week or month before (-1) or after (1). */
export function stepDate(view: CalendarView, date: PlainDate, direction: -1 | 1): PlainDate {
  if (view !== "month") return within(plus(date, direction * stepDays[view]));
  const start = monthStart(date, direction);
  const length = daysBetween(start, monthStart(start, 1));
  const day = Math.min(Number(date.slice(8)), length);
  return within(`${start.slice(0, 8)}${String(day).padStart(2, "0")}`);
}

/** The whole weeks that have these days. A day or three of them are then there too. */
function wholeWeeks({ from, to }: { from: PlainDate; to: PlainDate }) {
  return { from: within(weekStart(from)), to: within(plus(weekStart(to), 6)) };
}

/**
 * The days to read in advance for an address: those shown, before and after.
 * For days and weeks in whole weeks, also those a week away, as a swipe over the
 * week strip goes there.
 */
export function aheadRanges({ view, date }: { view: CalendarView | null; date: PlainDate }) {
  const by = view ?? "week";
  const dates = [date, stepDate(by, date, -1), stepDate(by, date, 1)];
  const ranges = dates.map((each) => loadRange({ view, date: each }));
  if (by !== "month") {
    ranges.push(...[-7, 7].map((days) => loadRange({ view: "week", date: within(plus(date, days)) })));
  }
  const whole = by === "month" ? ranges : ranges.map(wholeWeeks);
  return [...new Map(whole.map((range) => [`${range.from} ${range.to}`, range])).values()];
}

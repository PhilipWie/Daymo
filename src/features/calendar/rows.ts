// What the calendar shows as whole days: the row above the time axis, and the
// items of a day in the month.
import { instantOf } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

import { eventKey, type DueTaskView, type EventView } from "./types";

const DAY = 86_400_000;

/** All-day events and those of 24 hours or longer are bars, not on the time axis. */
export const isBar = (event: EventView) =>
  event.allDay || Date.parse(event.endsAt) - Date.parse(event.startsAt) >= DAY;

/**
 * The first and the last day of an event, as seen in the zone `timeZone`. An end
 * at midnight does not reach the next day.
 */
export function eventDays(
  event: EventView,
  timeZone: string,
): { first: PlainDate; last: PlainDate } {
  if (event.allDay) return { first: event.startDate, last: event.endDate };
  const [start, end] = [event.startsAt, event.endsAt].map((value) =>
    localTimeAt(new Date(value), timeZone),
  ) as [string, string];
  const first = start.slice(0, 10);
  let last = end.slice(0, 10);
  if (end.endsWith("T00:00") && event.endsAt !== event.startsAt) last = addDays(last, -1)!;
  // A clock that goes back over midnight can put the end before the start.
  return { first, last: last < first ? first : last };
}

type Placed = { event: EventView; first: PlainDate; last: PlainDate; start: number; end: number };

/** Earlier start first, then longer first, then by ID. */
function inOrder(events: EventView[], timeZone: string): Placed[] {
  const midnight = (date: PlainDate) => instantOf(date, "00:00", timeZone).getTime();
  return events
    .map((event) => ({
      event,
      ...eventDays(event, timeZone),
      start: event.allDay ? midnight(event.startDate) : Date.parse(event.startsAt),
      end: event.allDay ? midnight(addDays(event.endDate, 1)!) : Date.parse(event.endsAt),
    }))
    .sort(
      (a, b) => a.start - b.start || b.end - a.end || eventKey(a.event).localeCompare(eventKey(b.event)),
    );
}

export type Bar = {
  event: EventView;
  /** From 0, the top one. */
  row: number;
  /** The index of the first of the days that it covers, and how many. */
  column: number;
  span: number;
  /** Goes on before the first or after the last of the days. */
  continuesBefore: boolean;
  continuesAfter: boolean;
};

/** The bars over `days`, which follow each other, in as few rows as possible. */
export function layoutBars(events: EventView[], days: PlainDate[], timeZone: string): Bar[] {
  const from = days[0]!;
  const to = days.at(-1)!;
  /** The first free column of each row. */
  const free: number[] = [];
  return inOrder(events.filter(isBar), timeZone)
    .filter(({ first, last }) => first <= to && last >= from)
    .map(({ event, first, last }) => {
      const column = first < from ? 0 : daysBetween(from, first);
      const end = last > to ? days.length : daysBetween(from, last) + 1;
      let row = free.findIndex((next) => next <= column);
      if (row < 0) row = free.length;
      free[row] = end;
      return {
        event,
        row,
        column,
        span: end - column,
        continuesBefore: first < from,
        continuesAfter: last > to,
      };
    });
}

export type DayItem =
  | {
      kind: "bar" | "timed";
      event: EventView;
      /** Goes on before or after this day. */
      continuesBefore: boolean;
      continuesAfter: boolean;
    }
  | { kind: "task"; task: DueTaskView };

/**
 * For each of the days its items: the bars, then the timed events by their start,
 * then the due tasks in the order in which they are given.
 */
export function dayItems(
  events: EventView[],
  tasks: DueTaskView[],
  days: PlainDate[],
  timeZone: string,
): { date: PlainDate; items: DayItem[] }[] {
  const sorted = inOrder(events, timeZone);
  const placed = [
    ...sorted.filter(({ event }) => isBar(event)),
    ...sorted.filter(({ event }) => !isBar(event)),
  ];
  return days.map((date) => ({
    date,
    items: [
      ...placed
        .filter(({ first, last }) => first <= date && last >= date)
        .map(
          ({ event, first, last }): DayItem => ({
            kind: isBar(event) ? "bar" : "timed",
            event,
            continuesBefore: first < date,
            continuesAfter: last > date,
          }),
        ),
      ...tasks
        .filter((task) => task.dueDate === date)
        .map((task): DayItem => ({ kind: "task", task })),
    ],
  }));
}

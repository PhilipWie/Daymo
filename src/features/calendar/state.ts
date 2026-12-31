// The calendar as the browser holds it: the newest of the server by range, and
// how a change looks before the server has answered. Pure functions.
import { instantOf } from "@/lib/due-date";
import { addDays, lastDate } from "@/lib/recurrence/dates";
import { newer } from "@/lib/request";

import type { CalendarSnapshot, EventView } from "./types";

export type Store = Record<string, CalendarSnapshot>;

/** Ranges that are kept. Going back and forth needs no more. */
export const KEPT_RANGES = 4;

const rangeKey = ({ from, to }: { from: string; to: string }) => `${from} ${to}`;

/** Takes the snapshot if it is at least as new, and drops the oldest ranges. */
export function keep(store: Store, snapshot: CalendarSnapshot): Store {
  const key = rangeKey(snapshot);
  const next = newer(store[key] ?? null, snapshot)!;
  if (next === store[key]) return store;
  const others = Object.entries(store)
    .filter(([other]) => other !== key)
    .sort(([, a], [, b]) => b.readAt - a.readAt)
    .slice(0, KEPT_RANGES - 1);
  return Object.fromEntries([[key, next], ...others]);
}

export type Change =
  /** The event as it is after the change. */
  { type: "create" | "update"; event: EventView } | { type: "trash"; id: string };

const startOfDay = (date: string, timeZone: string) =>
  instantOf(date, "00:00", timeZone).getTime();

/** Whether the server would list it for these days, see `listEvents`. */
function touches(event: EventView, { from, to, timeZone }: CalendarSnapshot): boolean {
  if (event.allDay) return event.startDate <= to && event.endDate >= from;
  const first = startOfDay(from, timeZone);
  const next = startOfDay(addDays(to, 1) ?? lastDate, timeZone);
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  return start < next && (end > first || start >= first) && end >= first;
}

/** By start, as the server does. */
function inOrder(events: EventView[], timeZone: string): EventView[] {
  const start = (event: EventView) =>
    event.allDay ? startOfDay(event.startDate, timeZone) : Date.parse(event.startsAt);
  return events
    .map((event) => ({ event, at: start(event) }))
    .sort((a, b) => a.at - b.at || a.event.id.localeCompare(b.event.id))
    .map(({ event }) => event);
}

function apply(snapshot: CalendarSnapshot, change: Change): CalendarSnapshot {
  const id = change.type === "trash" ? change.id : change.event.id;
  const others = snapshot.events.filter((event) => event.id !== id);
  if (change.type === "trash" || !touches(change.event, snapshot)) {
    return { ...snapshot, events: others };
  }
  // Cannot be opened until the server has answered.
  const event = { ...change.event, pending: true };
  return { ...snapshot, events: inOrder([...others, event], snapshot.timeZone) };
}

/**
 * The calendar to show: the newer of what the page was rendered with and what
 * is stored of its range, with the pending changes.
 */
export function view(store: Store, rendered: CalendarSnapshot, changes: Change[]) {
  return changes.reduce(apply, newer(rendered, store[rangeKey(rendered)])!);
}

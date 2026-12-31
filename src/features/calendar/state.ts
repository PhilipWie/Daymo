// The calendar as the browser holds it: the newest of the server by range, and
// how a change looks before the server has answered. Pure functions.
import { instantOf } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { addDays, lastDate } from "@/lib/recurrence/dates";
import { newer } from "@/lib/request";
import { knownZone } from "@/lib/time-zone";

import { eventKey, type CalendarSnapshot, type EventView } from "./types";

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
  /** A single event, or one occurrence, as it is after the change. */
  | { type: "create" | "update" | "occurrence"; event: EventView }
  | { type: "trash"; id: string }
  | { type: "cancel"; id: string; date: PlainDate }
  /** A series as a whole: it shows as it is until the server has answered. */
  | { type: "pending"; id: string };

export const changedId = (change: Change) => ("event" in change ? change.event.id : change.id);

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
    .sort((a, b) => a.at - b.at || eventKey(a.event).localeCompare(eventKey(b.event)))
    .map(({ event }) => event);
}

function apply(snapshot: CalendarSnapshot, change: Change): CalendarSnapshot {
  const id = changedId(change);
  // No occurrence of a series with a change on its way can be opened.
  const waiting = (event: EventView) => (event.id === id ? { ...event, pending: true } : event);
  if (change.type === "pending") return { ...snapshot, events: snapshot.events.map(waiting) };

  const gone = (event: EventView) => {
    if (event.id !== id) return false;
    if (change.type === "cancel") return event.occurrenceDate === change.date;
    if (change.type === "occurrence") return eventKey(event) === eventKey(change.event);
    return true;
  };
  const events = snapshot.events.filter((event) => !gone(event)).map(waiting);
  if (!("event" in change) || !touches(change.event, snapshot)) return { ...snapshot, events };
  // Cannot be opened until the server has answered.
  const event = { ...change.event, pending: true };
  return { ...snapshot, events: inOrder([...events, event], snapshot.timeZone) };
}

/**
 * The calendar to show: the newer of what the page was rendered with and what
 * is stored of its range, with the pending changes. In a zone that this browser
 * knows, as nothing can be calculated in another one.
 */
export function view(store: Store, rendered: CalendarSnapshot, changes: Change[]) {
  const newest = newer(rendered, store[rangeKey(rendered)])!;
  const timeZone = knownZone(newest.timeZone);
  return changes.reduce(apply, timeZone === newest.timeZone ? newest : { ...newest, timeZone });
}

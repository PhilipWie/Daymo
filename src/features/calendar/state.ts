// The calendar as the browser holds it: the newest of the server by range, and
// how a change looks before the server has answered. Pure functions.
import { instantOf } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { addDays, lastDate } from "@/lib/recurrence/dates";
import { newer } from "@/lib/request";
import { knownZone } from "@/lib/time-zone";

import { eventKey, type CalendarSnapshot, type EventView } from "./types";

export type Store = Record<string, CalendarSnapshot>;

/** Ranges that are kept, in memory only. Enough for some weeks and months. */
export const KEPT_RANGES = 24;

/** Older than this, a range is read again. */
export const FRESH_FOR = 60_000;

type Days = { from: PlainDate; to: PlainDate };

export const rangeKey = ({ from, to }: Days) => `${from} ${to}`;

/** Too many entries in many days says nothing about fewer of them. */
export const covers = (kept: Days & { tooMany?: boolean }, { from, to }: Days) =>
  (kept.from === from && kept.to === to) || (!kept.tooMany && kept.from <= from && kept.to >= to);

/** When days were read from the server, by the clock of the browser. */
export type Read = Days & { tooMany?: boolean; at: number };

/** When these days were read last, if they were at all. */
export function lastRead(reads: Iterable<Read>, range: Days): number | undefined {
  let last: number | undefined;
  for (const read of reads) {
    if (covers(read, range) && (last === undefined || read.at > last)) last = read.at;
  }
  return last;
}

export function isFresh(reads: Iterable<Read>, range: Days, now: number): boolean {
  const last = lastRead(reads, range);
  return last !== undefined && now - last < FRESH_FOR;
}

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
function touches(event: EventView, { from, to }: Days, timeZone: string): boolean {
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
  if (!("event" in change) || !touches(change.event, snapshot, snapshot.timeZone)) return { ...snapshot, events };
  // Cannot be opened until the server has answered.
  const event = { ...change.event, pending: true };
  return { ...snapshot, events: inOrder([...events, event], snapshot.timeZone) };
}

/** The days of `range` out of a snapshot that has them all, as the server would list them. */
function cut(snapshot: CalendarSnapshot, range: Days): CalendarSnapshot {
  const { from, to } = range;
  if (snapshot.from === from && snapshot.to === to) return snapshot;
  const timeZone = knownZone(snapshot.timeZone);
  const events = snapshot.events.filter((event) => touches(event, range, timeZone));
  const listed = new Set(events.map(({ id }) => id));
  const first = startOfDay(from, timeZone);
  const next = startOfDay(addDays(to, 1) ?? lastDate, timeZone);
  return {
    ...snapshot,
    from,
    to,
    events,
    series: Object.fromEntries(Object.entries(snapshot.series).filter(([id]) => listed.has(id))),
    tasks: snapshot.tasks.filter(({ dueDate }) => dueDate >= from && dueDate <= to),
    // As `listBlocks` does.
    blocks: snapshot.blocks?.filter(
      ({ startsAt, endsAt }) => Date.parse(startsAt) < next && Date.parse(endsAt) > first,
    ),
  };
}

/** The one that was read last. Of two at the same time, the later one in the list. */
export const newestOf = (store: Store, rendered: CalendarSnapshot) =>
  Object.values(store).reduce(
    (newest, snapshot) => newer(newest, snapshot)!,
    rendered,
  );

export type Shown = CalendarSnapshot & {
  /** Nothing of these days has been read, so it has no entries yet. */
  missing?: true;
};

/** The newest that is there of these days, also as a part of more days. */
export function pick(store: Store, rendered: CalendarSnapshot, range: Days): Shown {
  const newest = newestOf(store, rendered);
  // What is not planned does not depend on the days, so it is always the newest.
  const { timeZone, unplanned, changesAt } = newest;
  let found: CalendarSnapshot | null = null;
  for (const snapshot of [rendered, ...Object.values(store)]) {
    // After a change of the zone, the days of the old one are other days.
    if (snapshot.timeZone === timeZone && covers(snapshot, range)) {
      found = newer(found, snapshot);
    }
  }
  if (!found) {
    const { from, to } = range;
    const none = { events: [], series: {}, tasks: [] };
    return { readAt: 0, from, to, timeZone, ...none, unplanned, changesAt, missing: true };
  }
  const part = cut(found, range);
  if (part.unplanned === unplanned && part.changesAt === changesAt) return part;
  return { ...part, unplanned, changesAt };
}

/**
 * The calendar to show: the newest that the page was rendered with or that is
 * stored of these days, with the pending changes. In a zone that this browser
 * knows, as nothing can be calculated in another one.
 */
export function view(
  store: Store,
  rendered: CalendarSnapshot,
  changes: Change[],
  range: Days = rendered,
): Shown {
  const found = pick(store, rendered, range);
  const timeZone = knownZone(found.timeZone);
  return changes.reduce(apply, timeZone === found.timeZone ? found : { ...found, timeZone });
}

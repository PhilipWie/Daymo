// The calendar as the browser holds it: the newest of the server by range, and
// how a change of a task looks before the server has answered. Pure functions.
import type { Change, ProjectView, TaskView } from "@/features/tasks/types";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween, lastDayOf } from "@/lib/recurrence/dates";
import { newer } from "@/lib/request";
import { knownZone } from "@/lib/time-zone";

import type { CalendarSnapshot, TaskEntry } from "./types";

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

/** As the server lists them: by day and time, one without a time first. */
const order = (a: TaskEntry, b: TaskEntry) => {
  const key = (task: TaskEntry) => `${task.date} ${task.dueTime ?? ""} ${task.id}`;
  return key(a) < key(b) ? -1 : 1;
};

const touches = (task: TaskEntry, { from, to }: Days) =>
  task.date <= to && lastDayOf(task) >= from;

const time = (value: string | null) => (value ? `${value.slice(0, 5)}:00` : null);

/** A new task as the calendar shows it, if it has a day. */
function entryFor(task: TaskView, projects: ProjectView[]): TaskEntry | undefined {
  if (!task.dueDate) return;
  const project = projects.find((other) => other.id === task.projectId);
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    version: task.version,
    projectId: task.projectId,
    projectName: project?.name ?? null,
    projectColor: project?.color ?? null,
    parent: null,
    date: task.dueDate,
    lastDate: task.lastDate ?? null,
    dueTime: time(task.dueTime),
    estimateMinutes: task.estimateMinutes ?? null,
    state: "open",
    overdue: false,
    repeats: !!task.recurrenceRule,
    occurrenceDate: task.recurrenceRule ? task.dueDate : null,
    seriesId: null,
  };
}

/** The values of an update on one entry. Null if it has no day any more. */
function updated(
  entry: TaskEntry,
  values: Partial<TaskView>,
  one: boolean,
  projects: ProjectView[],
): TaskEntry | null {
  const { title, notes, priority, projectId, dueDate, dueTime, lastDate, estimateMinutes } =
    values;
  if (dueDate === null) return null;
  const next = {
    ...entry,
    ...(title !== undefined && { title }),
    ...(notes !== undefined && { notes }),
    ...(priority !== undefined && { priority }),
    ...(estimateMinutes !== undefined && { estimateMinutes }),
  };
  if (projectId !== undefined) {
    const project = projects.find((other) => other.id === projectId);
    next.projectId = projectId;
    next.projectName = project?.name ?? null;
    next.projectColor = project?.color ?? null;
  }
  // The days of the other dates of a series are only known to the server.
  if (entry.repeats && !one) return next;
  if (dueTime !== undefined) {
    next.dueTime = time(dueTime);
    if (dueTime) next.lastDate = null;
  }
  if (dueDate !== undefined) {
    if (next.lastDate) next.lastDate = addDays(next.lastDate, daysBetween(next.date, dueDate));
    next.date = dueDate;
  }
  if (lastDate !== undefined) {
    next.lastDate = lastDate;
    if (lastDate) next.dueTime = null;
  }
  return next;
}

/** `onItsWay` for a change that the server has not answered yet. */
export function apply(
  snapshot: CalendarSnapshot,
  change: Change,
  projects: ProjectView[],
  onItsWay = true,
): CalendarSnapshot {
  if (change.type === "create") {
    if (snapshot.tasks.some((task) => task.id === change.task.id)) return snapshot;
    const made = entryFor(change.task, projects);
    if (!made || !touches(made, snapshot)) return snapshot;
    const entry = { ...made, ...(onItsWay && { pending: true }) };
    return { ...snapshot, tasks: [...snapshot.tasks, entry].sort(order) };
  }
  if (
    change.type !== "update" &&
    change.type !== "complete" &&
    change.type !== "reopen" &&
    change.type !== "trash"
  ) {
    return snapshot;
  }
  const { id, occurrenceDate } = change;
  const meant = (task: TaskEntry) =>
    task.id === id
      ? !occurrenceDate || task.occurrenceDate === occurrenceDate
      : // Completing and trashing also take the subtasks along.
        !occurrenceDate &&
        task.parent?.id === id &&
        (change.type === "complete" || change.type === "trash");
  if (!snapshot.tasks.some(meant) && !snapshot.unplanned?.tasks.some((task) => task.id === id)) {
    return snapshot;
  }

  let moved = false;
  const tasks = snapshot.tasks.flatMap((task): TaskEntry[] => {
    if (!meant(task)) return [task];
    const pending = onItsWay && { pending: true };
    switch (change.type) {
      case "trash":
        return [];
      case "complete":
        return [{ ...task, state: "done", overdue: false }];
      case "reopen":
        return [{ ...task, state: "open" }];
      case "update": {
        const next = updated(task, change.values, !!occurrenceDate, projects);
        moved ||= !!next && (next.date !== task.date || next.dueTime !== task.dueTime);
        return next && touches(next, snapshot) ? [{ ...next, ...pending }] : [];
      }
    }
  });
  // What got a time or is done is not waiting for one any more.
  const planned =
    change.type === "trash" ||
    change.type === "complete" ||
    (change.type === "update" && !!change.values.dueTime);
  const { unplanned } = snapshot;
  const left = planned && unplanned?.tasks.filter((task) => task.id !== id);
  return {
    ...snapshot,
    tasks: moved ? tasks.sort(order) : tasks,
    ...(left &&
      left.length < unplanned!.tasks.length && {
        unplanned: { tasks: left, total: unplanned!.total - 1 },
      }),
  };
}

/** The days of `range` out of a snapshot that has them all. */
function cut(snapshot: CalendarSnapshot, range: Days): CalendarSnapshot {
  const { from, to } = range;
  if (snapshot.from === from && snapshot.to === to) return snapshot;
  return { ...snapshot, from, to, tasks: snapshot.tasks.filter((task) => touches(task, range)) };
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

/**
 * A change that is done, for the days that were read before it: `readAt` is when
 * the server read what came with its answer, which is after the change.
 */
export type Done = { key: string; readAt: number; change: Change };

export type Past = {
  done: Done[];
  /**
   * What was read before `readAt` cannot be put right, as after an undo, so it is
   * not shown, except for the days of `held`, which were on screen then.
   */
  floor?: { readAt: number; held: string };
};

/** More than these changes are not kept. What is older than a dropped one is not shown. */
export const MAX_DONE = 50;

/**
 * Nothing that was read before `readAt` is shown again, but for the days of
 * `held`. With `stay` the changes done until then are still applied to those,
 * else they are forgotten, as they may have been taken back.
 */
export function outdate({ done, floor }: Past, readAt: number, held: string, stay = false): Past {
  return {
    done: stay ? done : done.filter((other) => other.readAt > readAt),
    floor: { readAt: Math.max(floor?.readAt ?? 0, readAt), held },
  };
}

/** One change for each key, the last one, in the order in which they were made. */
export function remember(past: Past, entry: Done, held: string): Past {
  const done = [...past.done.filter(({ key }) => key !== entry.key), entry];
  if (done.length <= MAX_DONE) return { ...past, done };
  const [dropped, ...rest] = done;
  return { done: rest, floor: outdate(past, dropped!.readAt, held).floor };
}

/** The newest that is there of these days, also as a part of more days. */
export function pick(
  store: Store,
  rendered: CalendarSnapshot,
  range: Days,
  floor?: Past["floor"],
): Shown {
  const newest = newestOf(store, rendered);
  // What is not planned does not depend on the days, so it is always the newest.
  const { timeZone, unplanned } = newest;
  let found: CalendarSnapshot | null = null;
  for (const snapshot of [rendered, ...Object.values(store)]) {
    // After a change of the zone, the days of the old one are other days.
    const outdated = floor && snapshot.readAt < floor.readAt && floor.held !== rangeKey(range);
    if (!outdated && snapshot.timeZone === timeZone && covers(snapshot, range)) {
      found = newer(found, snapshot);
    }
  }
  if (!found) {
    const { from, to } = range;
    return { readAt: 0, from, to, timeZone, tasks: [], unplanned, missing: true };
  }
  const part = cut(found, range);
  return part.unplanned === unplanned ? part : { ...part, unplanned };
}

/**
 * The calendar to show: the newest that the page was rendered with or that is
 * stored of these days, with the changes that are done since and the pending
 * ones. In a zone that this browser knows, as nothing can be calculated in
 * another one.
 */
export function view(
  store: Store,
  rendered: CalendarSnapshot,
  changes: Change[],
  range: Days = rendered,
  past: Past = { done: [] },
  projects: ProjectView[] = [],
): Shown {
  let found: Shown = pick(store, rendered, range, past.floor);
  if (!found.missing) {
    for (const { readAt, change } of past.done) {
      if (readAt > found.readAt) found = apply(found, change, projects, false);
    }
  }
  const timeZone = knownZone(found.timeZone);
  if (timeZone !== found.timeZone) found = { ...found, timeZone };
  return changes.reduce<Shown>((next, change) => apply(next, change, projects), found);
}

// What the calendar and a day show: every task with a day, and of a series each
// of its dates that it has not left out. Reads only.
import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { instantOf, today } from "../../lib/due-date";
import { rangeSchema } from "../../lib/day-range";
import type { PlainDate } from "../../lib/format";
import { addDays, daysBetween, lastDate, lastDayOf } from "../../lib/recurrence/dates";
import { datesIn, lastMissed, runningFrom, type DateState } from "../../lib/series";
import type { TaskPriority } from "../../lib/task-values";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { projects, tasks } from "../db/schema";

import type { Author } from "./actor";
import { withoutQueryDetails } from "./query-error";
import { notEndedSeries, notTrashed, selectTasks, type Reader, type Task } from "./records";
import { invalid, ok, parse, type ReadResult } from "./results";
import { seriesOf } from "./series-tasks";
import { readTimeZone } from "./user-settings";

/** A range with more entries is refused, as for a range with too many series. */
export const maxCalendarEntries = 10_000;
export const maxCalendarSeries = 2000;

// A task with a time and a length can reach into the days after its own: this
// many at most, see `maxEstimateMinutes`.
const longestDays = 7;

/** A task on one of its days. */
export type CalendarTask = {
  /** Of a series, the same for all its dates. */
  id: string;
  title: string;
  notes: string;
  priority: TaskPriority;
  version: number;
  /** Null in the Inbox, as are name and colour. */
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
  /** Only of a subtask. */
  parent: { id: string; title: string } | null;
  /** The day, of a series the date of this occurrence. */
  date: PlainDate;
  /** The last day of a task that takes whole days. */
  lastDate: PlainDate | null;
  /** `HH:MM:SS` */
  dueTime: string | null;
  estimateMinutes: number | null;
  state: DateState;
  /** Missed and still to be done. */
  overdue: boolean;
  repeats: boolean;
  /** Of a date of a series: pass it with the ID to act on it alone. */
  occurrenceDate: PlainDate | null;
  /** Of a task that was a date of a series. */
  seriesId: string | null;
};

type Row = { task: Task; parent: CalendarTask["parent"]; project: Project };
type Project = { name: string | null; color: string | null };

const later = (date: PlainDate, days: number) => addDays(date, days) ?? lastDate;

// Outside the trash and archived projects, as the lists show them.
const listed = and(notTrashed(tasks), isNull(projects.archivedAt), isNull(projects.deletedAt));

async function read(db: Reader, where: SQL | undefined, limit: number): Promise<Row[]> {
  const found = await selectTasks(db, and(where, notTrashed(tasks)), asc(tasks.id)).limit(limit);
  if (found.length === 0) return [];
  const parent = alias(tasks, "parent");
  const extra = await db
    .select({
      id: tasks.id,
      name: projects.name,
      color: projects.color,
      parentId: parent.id,
      parentTitle: parent.title,
    })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(parent, and(eq(parent.id, tasks.parentId), isNull(parent.deletedAt)))
    .where(and(sql`${tasks.id} = any(${sql.param(found.map((task) => task.id))}::uuid[])`, listed));
  const byId = new Map(extra.map((row) => [row.id, row]));
  return found.flatMap((task) => {
    const row = byId.get(task.id);
    if (!row) return [];
    const above = row.parentId ? { id: row.parentId, title: row.parentTitle! } : null;
    return [{ task, parent: above, project: { name: row.name, color: row.color } }];
  });
}

function entry(
  { task, parent, project }: Row,
  date: PlainDate,
  lastDay: PlainDate | null,
  state: DateState,
  overdue: boolean,
  occurrence: boolean,
): CalendarTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    version: task.version,
    projectId: task.projectId,
    projectName: project.name,
    projectColor: project.color,
    parent,
    date,
    lastDate: lastDay,
    dueTime: task.dueTime,
    estimateMinutes: task.estimateMinutes,
    state,
    overdue,
    repeats: !!task.recurrenceRule,
    occurrenceDate: occurrence ? date : null,
    seriesId: task.seriesId,
  };
}

const single = (row: Row, day: PlainDate) => {
  const { task } = row;
  const until = task.lastDate ?? task.dueDate!;
  const state = task.status === "completed" ? "done" : until < day ? "missed" : "open";
  return entry(row, task.dueDate!, task.lastDate, state, state === "missed", false);
};

const order = (a: CalendarTask, b: CalendarTask) => {
  const key = (task: CalendarTask) => `${task.date} ${task.dueTime ?? ""} ${task.id}`;
  return key(a) < key(b) ? -1 : 1;
};

const zoneOf = async (by: Author, db: Reader) =>
  parseTimeZone(await readTimeZone(by, db)) ?? defaultTimeZone;

const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/**
 * Every task and occurrence on the days from `from` to `to`, both included, by
 * day and time, one without a time first. Days and times are those of the user.
 */
export async function listCalendarTasks(
  by: Author,
  input: unknown,
  db: Database = getDb(),
  now = new Date(),
): Promise<ReadResult<CalendarTask[]>> {
  const { data, failure } = parse(rangeSchema, input);
  if (failure) return failure;
  const { from, to } = data;

  return withoutQueryDetails(async () => {
    const day = today(now, await zoneOf(by, db));
    const early = addDays(from, -longestDays) ?? from;
    const until = sql`coalesce(${tasks.lastDate}, ${tasks.dueDate})`;
    const { singles, series } = await db.transaction(async (tx) => {
      const singles = await read(
        tx,
        and(
          isNull(tasks.recurrenceRule),
          isNotNull(tasks.dueDate),
          lte(tasks.dueDate, to),
          sql`${until} >= ${early}`,
        ),
        // One more says that there are too many, without reading them all.
        maxCalendarEntries + 1,
      );
      const series = await read(
        tx,
        and(
          isNotNull(tasks.recurrenceRule),
          // The first open date can be before the one that the rule counts from.
          sql`least(${tasks.recurrenceStart}, ${tasks.dueDate}) <= ${to}`,
          // A completed series has only what is done.
          or(
            eq(tasks.status, "open"),
            sql`${until} >= ${early}`,
            sql`${tasks.doneBefore} > ${early}`,
          ),
        ),
        maxCalendarSeries + 1,
      );
      return { singles, series };
    }, snapshot);
    if (singles.length > maxCalendarEntries || series.length > maxCalendarSeries) {
      return invalid("too_many_entries");
    }

    const found = singles
      .map((row) => single(row, day))
      .filter((task) => lastDayOf(task) >= from);
    for (const row of series) {
      const { task } = row;
      const span = task.lastDate ? daysBetween(task.dueDate!, task.lastDate) : 0;
      const start = addDays(from, -span - longestDays) ?? from;
      for (const { date, state, overdue } of datesIn(seriesOf(task)!, start, to, day)) {
        const lastDay = task.lastDate ? later(date, span) : null;
        const one = entry(row, date, lastDay, state, overdue, true);
        if (lastDayOf(one) >= from) found.push(one);
      }
      // Stops the work as soon as it is too much.
      if (found.length > maxCalendarEntries) return invalid("too_many_entries");
    }
    return ok(found.sort(order));
  });
}

export type DayTasks = {
  /** Open and due by today, of a series its last missed date and today's. */
  due: CalendarTask[];
  /** Completed today, subtasks too, the last one first. Without a day it has today. */
  completed: CalendarTask[];
};

/** What matters today in the zone of the user. */
export async function listDueToday(
  by: Author,
  db: Database = getDb(),
  now = new Date(),
): Promise<ReadResult<DayTasks>> {
  return withoutQueryDetails(async () => {
    const zone = await zoneOf(by, db);
    const day = today(now, zone);
    const [first, next] = [day, later(day, 1)].map((date) => instantOf(date, "00:00", zone));
    return db.transaction(async (tx) => {
      const open = await read(
        tx,
        and(eq(tasks.status, "open"), lte(tasks.dueDate, day)),
        maxCalendarEntries,
      );
      const completed = await read(
        tx,
        and(
          eq(tasks.status, "completed"),
          notEndedSeries,
          gte(tasks.completedAt, first!),
          lt(tasks.completedAt, next!),
        ),
        maxCalendarEntries,
      );
      const due = open.flatMap((row) => {
        const series = seriesOf(row.task);
        if (!series) return [single(row, day)];
        const span = series.spanDays!;
        const missed = lastMissed(series, day);
        // The last missed one, and those of today or still running.
        const found = [
          ...(missed ? datesIn(series, missed, missed, day) : []),
          ...datesIn(series, runningFrom(series, day), day, day),
        ];
        return found
          .filter(({ state }) => state !== "done")
          .map(({ date, state, overdue }) => {
            const lastDay = row.task.lastDate ? later(date, span) : null;
            return entry(row, date, lastDay, state, overdue, true);
          });
      });
      return ok({
        due: due.sort(order),
        completed: completed
          .sort((a, b) => b.task.completedAt!.getTime() - a.task.completedAt!.getTime())
          // One without a day counts for today, on which it was done.
          .map((row) => single({ ...row, task: { ...row.task, dueDate: row.task.dueDate ?? day } }, day)),
      });
    }, snapshot);
  });
}

/** `listUnplanned` gives this many tasks and counts the rest. */
export const maxUnplanned = 100;

export type UnplannedTask = {
  id: string;
  title: string;
  version: number;
  projectId: string | null;
  projectColor: string | null;
  dueDate: PlainDate | null;
  estimateMinutes: number | null;
};

/**
 * The open tasks without a parent that have no time yet, the next due first, then
 * by priority and place. Not a series, whose dates the calendar has, and not a
 * task over several days. Archived projects are left out.
 */
export async function listUnplanned(
  _by: Author,
  db: Database = getDb(),
): Promise<ReadResult<{ tasks: UnplannedTask[]; total: number }>> {
  return withoutQueryDetails(async () => {
    const rows = await db
      .select({
        id: tasks.id,
        title: tasks.title,
        version: tasks.version,
        projectId: tasks.projectId,
        projectColor: projects.color,
        dueDate: tasks.dueDate,
        estimateMinutes: tasks.estimateMinutes,
        // Counted before the limit, in the same query.
        total: sql<number>`(${count()} over ())::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          isNull(tasks.parentId),
          eq(tasks.status, "open"),
          isNull(tasks.dueTime),
          isNull(tasks.lastDate),
          isNull(tasks.recurrenceRule),
          listed,
        ),
      )
      .orderBy(asc(tasks.dueDate), desc(tasks.priority), asc(tasks.position), asc(tasks.id))
      .limit(maxUnplanned);
    return ok({
      tasks: rows.map(({ id, title, version, projectId, projectColor, dueDate, estimateMinutes }) => {
        return { id, title, version, projectId, projectColor, dueDate, estimateMinutes };
      }),
      total: rows[0]?.total ?? 0,
    });
  });
}

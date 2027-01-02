// The reads that the kinds of items are described with. They do not depend on the
// registry, so that the descriptions can use them.
import {
  and,
  eq,
  getTableColumns,
  isNull,
  ne,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { Database } from "../db/client";
import { events, projects, tags, tasks } from "../db/schema";

import type { EventCompletions, EventException, EventExceptions } from "./series";

/** Read access to the database or to a transaction. */
export type Reader = Pick<Database, "select">;

// `Event` is taken by the DOM.
export type CalendarEvent = Omit<typeof events.$inferSelect, "recurrenceLastDay"> & {
  /** The changed and cancelled occurrences of a series. */
  exceptions: EventExceptions;
  /** Those of a series. `completedAt` of a series itself is null. */
  completions: EventCompletions;
};
export type Project = typeof projects.$inferSelect;
// The database derives these from other columns: two from `parentId`, and
// `searchText` from the title and the notes.
const derived = { isSubtask: true, parentIsSubtask: true, searchText: true } as const;
export type Task = Omit<typeof tasks.$inferSelect, keyof typeof derived> & { tagIds: string[] };
const taskColumns = Object.fromEntries(
  Object.entries(getTableColumns(tasks)).filter(([name]) => !(name in derived)),
) as Omit<ReturnType<typeof getTableColumns<typeof tasks>>, keyof typeof derived>;
export type Tag = typeof tags.$inferSelect;

type ExceptionRow = {
  occurrence_date: string;
  cancelled: boolean;
  title: string | null;
  notes: string | null;
  all_day: boolean | null;
  starts_at: string | null;
  ends_at: string | null;
  timezone: string | null;
  start_date: string | null;
  end_date: string | null;
};

// In the same query as the event, as the tags of a task.
const exceptionRows = sql<ExceptionRow[]>`(
  select coalesce(jsonb_agg(to_jsonb(x) order by x.occurrence_date), '[]')
  from event_exceptions x where x.event_id = events.id)`;

/** The dates whose completions are read, and those of moved occurrences. */
export type CompletionDates = { from: string; to: string };

const completionRows = (dates?: CompletionDates) => sql<[string, string][]>`(
  select coalesce(jsonb_agg(jsonb_build_array(c.occurrence_date, c.completed_at)
    order by c.occurrence_date), '[]')
  from event_completions c where c.event_id = events.id${
    dates
      ? sql` and (c.occurrence_date between ${dates.from} and ${dates.to} or exists (
          select 1 from event_exceptions m
          where m.event_id = c.event_id and m.occurrence_date = c.occurrence_date
            and (m.starts_at is not null or m.start_date is not null)))`
      : sql``
  })`;

const iso = (instant: string) => new Date(instant).toISOString();

function exceptionOf(row: ExceptionRow): EventException {
  if (row.cancelled) return { cancelled: true };
  const text = {
    ...(row.title !== null && { title: row.title }),
    ...(row.notes !== null && { notes: row.notes }),
  };
  if (row.all_day === null) return text;
  return row.all_day
    ? { ...text, allDay: true, startDate: row.start_date!, endDate: row.end_date! }
    : {
        ...text,
        allDay: false,
        startsAt: iso(row.starts_at!),
        endsAt: iso(row.ends_at!),
        timezone: row.timezone!,
      };
}

const derivedOfEvents = { recurrenceLastDay: true } as const;
const eventColumns = Object.fromEntries(
  Object.entries(getTableColumns(events)).filter(([name]) => !(name in derivedOfEvents)),
) as Omit<ReturnType<typeof getTableColumns<typeof events>>, keyof typeof derivedOfEvents>;

/** The events that match, with their exceptions and completions. */
export async function selectEvents(
  read: Reader,
  where: SQL | undefined,
  /** At most this many, whichever they are. */
  limit?: number,
  /** Without it, all completions. */
  completionDates?: CompletionDates,
): Promise<CalendarEvent[]> {
  const query = read
    .select({
      ...eventColumns,
      exceptions: exceptionRows,
      completions: completionRows(completionDates),
    })
    .from(events)
    .where(where);
  const rows = await (limit === undefined ? query : query.limit(limit));
  return rows.map(({ exceptions, completions, ...event }) => ({
    ...event,
    // A series may have a value from before it was one.
    completedAt: event.recurrenceRule ? null : event.completedAt,
    completions: Object.fromEntries(completions.map(([date, at]) => [date, iso(at)])),
    exceptions: Object.fromEntries(
      exceptions.map((row) => [row.occurrence_date, exceptionOf(row)]),
    ),
  }));
}

/** The one condition that keeps the trash out of normal queries. */
export const notTrashed = (table: typeof tasks | typeof projects | typeof events) => isNull(table.deletedAt);

/** The list of a task: the subtasks of its parent, else a project or the Inbox. */
export function taskList(parentId: string | null, projectId: string | null) {
  if (parentId) return eq(tasks.parentId, parentId);
  return and(
    isNull(tasks.parentId),
    projectId ? eq(tasks.projectId, projectId) : isNull(tasks.projectId),
  );
}

/**
 * Whether the column is one of the IDs. They are one array parameter, because a
 * query takes at most 65,535 parameters.
 */
export const isAnyOf = (column: PgColumn, ids: string[]) =>
  sql`${column} = any(${sql.param(ids)}::uuid[])`;

// In the same query, so that a task and its tags are of the same moment. Spelled
// out, because Drizzle drops the table names of columns in such a field.
export const tagIds = sql<string[]>`array(
  select tt.tag_id::text from task_tags tt where tt.task_id = tasks.id order by tt.tag_id)`;

/** The tasks that match, with their tags. */
export function selectTasks(read: Reader, where: SQL | undefined, ...order: SQL[]) {
  return read
    .select({ ...taskColumns, tagIds })
    .from(tasks)
    .where(where)
    .orderBy(...order);
}

/** The same expression as the unique index of the tags. */
export const tagNameKey = (name: SQLWrapper) =>
  sql`normalize(casefold(normalize(${name}, NFC) collate "pg_unicode_fast"), NFC)`;

/** The ID of another tag with this name, whatever its case or Unicode form. */
export async function tagNamed(read: Reader, name: string, otherThan?: string) {
  const [found] = await read
    .select({ id: tags.id })
    .from(tags)
    .where(
      and(
        sql`${tagNameKey(tags.name)} = ${tagNameKey(sql`${name}::text`)}`,
        otherThan ? ne(tags.id, otherThan) : undefined,
      ),
    );
  return found?.id;
}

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

/** Read access to the database or to a transaction. */
export type Reader = Pick<Database, "select">;

// `Event` is taken by the DOM.
export type CalendarEvent = typeof events.$inferSelect;
export type Project = typeof projects.$inferSelect;
// The database derives these from other columns: two from `parentId`, and
// `searchText` from the title and the notes.
const derived = { isSubtask: true, parentIsSubtask: true, searchText: true } as const;
export type Task = Omit<typeof tasks.$inferSelect, keyof typeof derived> & { tagIds: string[] };
const taskColumns = Object.fromEntries(
  Object.entries(getTableColumns(tasks)).filter(([name]) => !(name in derived)),
) as Omit<ReturnType<typeof getTableColumns<typeof tasks>>, keyof typeof derived>;
export type Tag = typeof tags.$inferSelect;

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

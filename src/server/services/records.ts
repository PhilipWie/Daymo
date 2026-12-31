// Reads projects, tasks and tags. An item as returned here is also what the
// audit log stores, so it must be complete enough to restore it.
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

import type { AuditedEntity } from "../../lib/task-values";
import type { Database } from "../db/client";
import { projects, tags, tasks } from "../db/schema";

/** Read access to the database or to a transaction. */
export type Reader = Pick<Database, "select">;

export type Project = typeof projects.$inferSelect;
// The database derives these from other columns: two from `parentId`, and
// `searchText` from the title and the notes.
const derived = { isSubtask: true, parentIsSubtask: true, searchText: true } as const;
export type Task = Omit<typeof tasks.$inferSelect, keyof typeof derived> & { tagIds: string[] };
const taskColumns = Object.fromEntries(
  Object.entries(getTableColumns(tasks)).filter(([name]) => !(name in derived)),
) as Omit<ReturnType<typeof getTableColumns<typeof tasks>>, keyof typeof derived>;
export type Tag = typeof tags.$inferSelect;
export type Items = { task: Task; project: Project; tag: Tag };

/** The one condition that keeps the trash out of normal queries. */
export const notTrashed = (table: typeof tasks | typeof projects) => isNull(table.deletedAt);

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

const loaders: { [E in AuditedEntity]: (read: Reader, ids: string[]) => Promise<Items[E][]> } = {
  task: (read, ids) => selectTasks(read, isAnyOf(tasks.id, ids)),
  project: (read, ids) => read.select().from(projects).where(isAnyOf(projects.id, ids)),
  tag: (read, ids) => read.select().from(tags).where(isAnyOf(tags.id, ids)),
};

/** The items with these IDs in the same order, including trashed ones. */
export async function loadItems<E extends AuditedEntity>(
  read: Reader,
  entity: E,
  ids: string[],
): Promise<Items[E][]> {
  if (ids.length === 0) return [];
  const rows = await loaders[entity](read, ids);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function loadItem<E extends AuditedEntity>(
  read: Reader,
  entity: E,
  id: string,
): Promise<Items[E] | undefined> {
  return (await loadItems(read, entity, [id]))[0];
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

// Reads projects, tasks and tags. An item as returned here is also what the
// audit log stores, so it must be complete enough to restore it.
import { asc, getTableColumns, inArray, isNull } from "drizzle-orm";

import type { AuditedEntity } from "../../lib/task-values";
import type { Database } from "../db/client";
import { projects, tags, tasks, taskTags } from "../db/schema";

/** Read access to the database or to a transaction. */
export type Reader = Pick<Database, "select">;

export type Project = typeof projects.$inferSelect;
// The database derives these two from `parentId`.
const derived = { isSubtask: true, parentIsSubtask: true } as const;
export type Task = Omit<typeof tasks.$inferSelect, keyof typeof derived> & { tagIds: string[] };
const taskColumns = Object.fromEntries(
  Object.entries(getTableColumns(tasks)).filter(([name]) => !(name in derived)),
) as Omit<ReturnType<typeof getTableColumns<typeof tasks>>, keyof typeof derived>;
export type Tag = typeof tags.$inferSelect;
export type Items = { task: Task; project: Project; tag: Tag };

/** The one condition that keeps the trash out of normal queries. */
export const notTrashed = (table: typeof tasks | typeof projects) => isNull(table.deletedAt);

async function loadTasks(read: Reader, ids: string[]): Promise<Task[]> {
  const rows = await read.select(taskColumns).from(tasks).where(inArray(tasks.id, ids));
  const links = await read
    .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
    .from(taskTags)
    .where(inArray(taskTags.taskId, ids))
    .orderBy(asc(taskTags.tagId));
  const tagIds = new Map<string, string[]>(rows.map((row) => [row.id, []]));
  for (const link of links) tagIds.get(link.taskId)!.push(link.tagId);
  return rows.map((row) => ({ ...row, tagIds: tagIds.get(row.id)! }));
}

const loaders: { [E in AuditedEntity]: (read: Reader, ids: string[]) => Promise<Items[E][]> } = {
  task: loadTasks,
  project: (read, ids) => read.select().from(projects).where(inArray(projects.id, ids)),
  tag: (read, ids) => read.select().from(tags).where(inArray(tags.id, ids)),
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

import { getTableColumns, sql } from "drizzle-orm";

import {
  assignTagsSchema,
  createTagSchema,
  itemIdSchema,
  renameTagSchema,
  versionSchema,
} from "../../lib/task-input";
import { getDb, type Database } from "../db/client";
import { tags } from "../db/schema";

import type { Author } from "./actor";
import { changeItem, runChange } from "./change";
import { withoutQueryDetails } from "./query-error";
import {
  isAnyOf,
  loadItem,
  tagNamed,
  tagNameKey,
  type Tag,
  type Task,
} from "./records";
import { invalid, ok, parse, type ReadResult, type WriteResult } from "./results";

export async function createTag(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Tag>> {
  const { data, failure } = parse(createTagSchema, input);
  if (failure) return failure;

  return runChange(by, db, async (change) => {
    const existingId = await tagNamed(change.read, data.name);
    if (existingId) return invalid("tag_exists", { existingId });
    const id = await change.insert("tag", data);
    return ok((await loadItem(change.read, "tag", id))!);
  });
}

export async function renameTag(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Tag>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(renameTagSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { name, expectedVersion } = data;

  const target = { entity: "tag" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, tag) => {
    const existingId = await tagNamed(change.read, name, tag.id);
    if (existingId) return invalid("tag_exists", { existingId });
    await change.update("update", "tag", [tag.id], { name });
  });
}

/** Deletes a tag for good and removes it from its tasks. The tasks stay. */
export async function deleteTag(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<Tag>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  return changeItem(by, db, { entity: "tag", id: item.data, ...data }, async (change, tag) => {
    await change.deleteTag(tag.id);
  });
}

/** Replaces the tags of a task. */
export async function assignTags(
  by: Author,
  taskId: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const item = parse(itemIdSchema, taskId);
  const { data, failure } = parse(assignTagsSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { tagIds, expectedVersion } = data;

  const target = { entity: "task" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, task) => {
    const found = tagIds.length
      ? await change.read.select({ id: tags.id }).from(tags).where(isAnyOf(tags.id, tagIds))
      : [];
    if (found.length !== tagIds.length) return invalid("tag_not_found");
    await change.setTaskTags("update", task.id, tagIds);
  });
}

export async function listTags(_by: Author, db: Database = getDb()): Promise<ReadResult<Tag[]>> {
  return withoutQueryDetails(async () =>
    ok(await db.select().from(tags).orderBy(tagNameKey(tags.name))),
  );
}

export type TagWithCount = Tag & {
  /** Tasks outside the trash that have this tag. */
  taskCount: number;
};

export async function listTagsWithCounts(
  _by: Author,
  db: Database = getDb(),
): Promise<ReadResult<TagWithCount[]>> {
  // Spelled out, because Drizzle drops the table names of columns in such a field.
  const taskCount = sql<number>`(
    select count(*)::int from task_tags tt join tasks t on t.id = tt.task_id
    where tt.tag_id = tags.id and t.deleted_at is null)`;
  return withoutQueryDetails(async () =>
    ok(
      await db
        .select({ ...getTableColumns(tags), taskCount })
        .from(tags)
        .orderBy(tagNameKey(tags.name)),
    ),
  );
}

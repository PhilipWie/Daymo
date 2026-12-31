// Tags. They have no trash: deleting one removes it from its tasks.
import { and, eq } from "drizzle-orm";

import { tags, tasks, taskTags } from "../../db/schema";

import type { Change } from "../change";
import { isAnyOf, notTrashed, tagNamed, type Reader } from "../queries";

import { after, refuse, type KindDescription, type Plan } from "./kind";

async function check(read: Reader, plan: Plan) {
  const names = [
    ...plan.tag.returning.map((tag) => ({ id: tag.id as string, name: tag.name as string })),
    ...[...plan.tag.updates.values()].map((tag) => ({ id: tag.id, name: after(tag).name as string })),
  ];
  for (const { id, name } of names) {
    const other = await tagNamed(read, name, id);
    if (other && !plan.tag.removed.includes(other)) refuse("tag_name_taken");
  }
  if (plan.tag.removed.length === 0) return;
  // Tasks in the trash lose the tag, as when a tag is deleted.
  const links = await read
    .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
    .from(taskTags)
    .innerJoin(tasks, eq(tasks.id, taskTags.taskId))
    .where(and(isAnyOf(taskTags.tagId, plan.tag.removed), notTrashed(tasks)));
  for (const { taskId, tagId } of links) {
    const planned = plan.task.updates.get(taskId);
    // What this undo moves into the trash is no longer a use.
    if (planned && after(planned).deletedAt) continue;
    const kept = planned?.values.tagIds as string[] | undefined;
    if (!kept || kept.includes(tagId)) refuse("tag_in_use");
  }
}

export const tagKind = {
  table: tags,
  load: (read: Reader, ids: string[]) => read.select().from(tags).where(isAnyOf(tags.id, ids)),
  titleField: "name",
  undo: { check, remove: (change: Change, id: string) => change.deleteTag(id) },
} satisfies KindDescription;

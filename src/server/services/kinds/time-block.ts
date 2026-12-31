// Time blocks: time that is planned for a task. They have no trash. A removed one
// comes back by undoing the removal, and those of a task in the trash are hidden
// with it.
import { and, isNotNull } from "drizzle-orm";

import { maxBlockMinutes } from "../../../lib/block-length";
import { tasks, timeBlocks } from "../../db/schema";

import { isAnyOf, type Reader } from "../queries";

import { after, refuse, type KindDescription, type Plan } from "./kind";

// The database checks the length too.
const maxBlockMs = maxBlockMinutes * 60_000;

const load = (read: Reader, ids: string[]) =>
  read.select().from(timeBlocks).where(isAnyOf(timeBlocks.id, ids));

/** Refuses what the services would not allow. */
async function check(read: Reader, plan: Plan) {
  const { updates, returning, removed } = plan.time_block;
  // A field that another change wrote later stays, and may not fit what comes back.
  for (const item of updates.values()) {
    const { startsAt, endsAt } = after(item);
    const length = Date.parse(endsAt as string) - Date.parse(startsAt as string);
    if (length <= 0 || length > maxBlockMs) refuse("block_times_do_not_fit");
  }
  const present = await load(read, [...updates.keys(), ...removed]);
  const taskIds = [
    ...present.map((block) => block.taskId),
    ...returning.map((block) => block.taskId as string),
  ];
  if (taskIds.length === 0) return;
  // The blocks of a task in the trash cannot be changed. A task that the same
  // undo writes is judged as it will be.
  const trashed = await read
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(isAnyOf(tasks.id, taskIds), isNotNull(tasks.deletedAt)));
  const stays = trashed.some(({ id }) => {
    const planned = plan.task.updates.get(id);
    return !planned || !!after(planned).deletedAt;
  });
  if (stays) refuse("task_in_trash");
}

export const timeBlockKind = {
  table: timeBlocks,
  load,
  // It has no name of its own: it is called after its task.
  titleField: "taskId",
  references: { taskId: "task" },
  history: { hidden: ["taskId"], listedLast: true },
  owner: { kind: "task", field: "taskId", column: timeBlocks.taskId },
  undo: { check },
} satisfies KindDescription;

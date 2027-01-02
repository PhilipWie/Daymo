// Time blocks, which became the time of a task. Their table and history stay, and
// they are deleted for good with their task.
import { timeBlocks } from "../../db/schema";

import { isAnyOf, type Reader } from "../queries";

import type { KindDescription } from "./kind";

export const timeBlockKind = {
  table: timeBlocks,
  load: (read: Reader, ids: string[]) =>
    read.select().from(timeBlocks).where(isAnyOf(timeBlocks.id, ids)),
  // It has no name of its own: it is called after its task.
  titleField: "taskId",
  references: { taskId: "task" },
  history: { hidden: ["taskId"], listRank: 2 },
  owner: { kind: "task", field: "taskId", column: timeBlocks.taskId },
} satisfies KindDescription;

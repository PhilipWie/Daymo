// Focus sessions and breaks. They have no trash. A removed one comes back by
// undoing the removal. They stay when their task is deleted for good.
import { focusSessions } from "../../db/schema";

import { isAnyOf, type Reader } from "../queries";

import type { KindDescription } from "./kind";

export const focusSessionKind = {
  table: focusSessions,
  load: (read: Reader, ids: string[]) =>
    read.select().from(focusSessions).where(isAnyOf(focusSessions.id, ids)),
  // It has no name of its own: it is called after its task.
  titleField: "taskId",
  references: { taskId: "task" },
  history: { hidden: ["taskId"], defaults: { pausedSeconds: 0 }, listedLast: true },
  detached: { kind: "task", field: "taskId", column: focusSessions.taskId },
} satisfies KindDescription;

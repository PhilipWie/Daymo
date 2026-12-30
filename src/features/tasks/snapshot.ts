// The task lists as the browser gets them, only on the server.
import { listTasksByStatus } from "@/server/services/tasks";

import { toTaskView, type Snapshot } from "./types";

/** The Inbox. Projects follow with their own issue. */
export async function readSnapshot(): Promise<Snapshot> {
  // Before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  const result = await listTasksByStatus("ui", { projectId: null });
  if (result.status !== "ok") throw new Error(`Tasks could not be listed: ${result.status}`);
  const { open, completed, completedTotal } = result.value;
  return {
    readAt,
    open: open.map(toTaskView),
    completed: completed.map(toTaskView),
    completedTotal,
  };
}

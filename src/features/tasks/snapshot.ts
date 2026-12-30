// The task lists as the browser gets them, only on the server.
import { listTasksByStatus } from "@/server/services/tasks";

import { toTaskView, type Snapshot } from "./types";

/** The Inbox. Projects follow with their own issue. */
export async function readSnapshot(): Promise<Snapshot> {
  // Taken before the read: the lists have everything that was saved before this
  // time, and maybe more. So of two reads that overlap, the one with the later
  // time can have the older data, until the next read.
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

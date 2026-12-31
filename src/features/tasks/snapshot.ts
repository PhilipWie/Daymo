// The task lists as the browser gets them, only on the server.
import { z } from "zod";

import { listProjectsWithCounts } from "@/server/services/projects";
import { listTagsWithCounts } from "@/server/services/tags";
import { countInbox, listTasksByStatus } from "@/server/services/tasks";
import { readTimeZone } from "@/server/services/user-settings";

import {
  inbox,
  toProjectView,
  toTagView,
  toTaskView,
  type ListKey,
  type Snapshot,
  type TaskLists,
} from "./types";

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`Tasks could not be listed: ${result.status}`);
  return (result as { value: T }).value;
}

async function readList(key: ListKey): Promise<TaskLists> {
  const projectId = key === inbox ? null : key;
  const { open, completed, completedTotal, subtasks } = value(
    await listTasksByStatus("ui", { projectId }),
  );
  const views = (tasks: typeof open) =>
    tasks.map((task) =>
      toTaskView(
        task,
        subtasks.filter((subtask) => subtask.parentId === task.id),
      ),
    );
  return { open: views(open), completed: views(completed), completedTotal };
}

/** The lists that a change asks to have back with its answer. */
export const listsSchema = z.array(z.union([z.literal(inbox), z.uuid()])).max(4);

/** The projects, tags and counts, and the lists with these keys. */
export async function readSnapshot(keys: ListKey[]): Promise<Snapshot> {
  // Taken before the read: the lists have everything that was saved before this
  // time, and maybe more. So of two reads that overlap, the one with the later
  // time can have the older data, until the next read.
  const readAt = Date.now();
  const lists: Snapshot["lists"] = {};
  for (const key of new Set(keys)) lists[key] = await readList(key);
  return {
    readAt,
    lists,
    meta: {
      projects: value(await listProjectsWithCounts("ui")).map(toProjectView),
      tags: value(await listTagsWithCounts("ui")).map(toTagView),
      inboxOpen: value(await countInbox("ui")),
      timeZone: await readTimeZone("ui"),
    },
  };
}

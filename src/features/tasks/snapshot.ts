// The task lists as the browser gets them, only on the server.
import { z } from "zod";

import { authorOf, type Author } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listProjectsWithCounts } from "@/server/services/projects";
import { listTagsWithCounts } from "@/server/services/tags";
import { listDueToday } from "@/server/services/calendar";
import {
  countInbox,
  listAllTasks,
  listTasksByStatus,
  listToday,
} from "@/server/services/tasks";
import { readTimeZone } from "@/server/services/user-settings";

import {
  all,
  inbox,
  maxLists,
  toProjectView,
  toTagView,
  todayList,
  toTaskView,
  type ListKey,
  type Snapshot,
  type TaskLists,
  type TaskView,
} from "./types";

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`Tasks could not be listed: ${result.status}`);
  return (result as { value: T }).value;
}

/** Says which dates of the series are due by today, as one series is one task. */
async function addDueDates(by: Author, tasks: TaskView[]) {
  const dates = new Map<string, string[]>();
  for (const entry of value(await listDueToday(by)).due) {
    if (entry.occurrenceDate) {
      dates.set(entry.id, [...(dates.get(entry.id) ?? []), entry.occurrenceDate]);
    }
  }
  for (const task of tasks) {
    if (task.recurrenceRule) task.dueDates = dates.get(task.id) ?? [];
  }
}

async function readList(by: Author, key: ListKey): Promise<TaskLists> {
  const read =
    key === all
      ? await listAllTasks(by)
      : key === todayList
        ? await listToday(by)
        : await listTasksByStatus(by, { projectId: key === inbox ? null : key });
  const { open, completed, completedTotal, subtasks, ...rest } = value(read);
  const views = (tasks: typeof open) =>
    tasks.map((task) =>
      toTaskView(
        task,
        subtasks.filter((subtask) => subtask.parentId === task.id),
      ),
    );
  const list = { open: views(open), completed: views(completed), completedTotal, ...rest };
  if (key === todayList) await addDueDates(by, list.open);
  return list;
}

/** The lists that a change asks to have back with its answer. */
export const listsSchema = z
  .array(z.union([z.literal(inbox), z.literal(all), z.literal(todayList), z.uuid()]))
  .max(maxLists);

/** The projects, tags and counts, and the lists with these keys. */
export async function readSnapshot(session: Session, keys: ListKey[]): Promise<Snapshot> {
  const by = authorOf(session);
  // Taken before the read: the lists have everything that was saved before this
  // time, and maybe more. So of two reads that overlap, the one with the later
  // time can have the older data, until the next read.
  const readAt = Date.now();
  const lists: Snapshot["lists"] = {};
  for (const key of new Set(keys)) lists[key] = await readList(by, key);
  return {
    readAt,
    lists,
    meta: {
      projects: value(await listProjectsWithCounts(by)).map(toProjectView),
      tags: value(await listTagsWithCounts(by)).map(toTagView),
      inboxOpen: value(await countInbox(by)),
      timeZone: await readTimeZone(by),
    },
  };
}

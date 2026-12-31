// Projects.
import { and, eq, isNotNull } from "drizzle-orm";

import { projects, tasks } from "../../db/schema";

import { isAnyOf, notTrashed, selectTasks, type Reader } from "../queries";
import { plain } from "../snapshot";

import {
  after,
  changes,
  live,
  refuse,
  type KindDescription,
  type Plan,
  type TrashedItem,
} from "./kind";

async function check(read: Reader, plan: Plan) {
  // Projects that go into the trash must leave no task behind.
  for (const project of plan.project.updates.values()) {
    if (!changes(project, "deletedAt") || !after(project).deletedAt) continue;
    const rows = await read
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.projectId, project.id), notTrashed(tasks)));
    const members = new Set(rows.map((row) => row.id));
    for (const task of plan.task.updates.values()) {
      if (after(task).projectId === project.id) members.add(task.id);
    }
    const found = new Map(
      (await selectTasks(read, isAnyOf(tasks.id, [...members]))).map((task) => [
        task.id,
        plain(task),
      ]),
    );
    for (const id of members) {
      const planned = plan.task.updates.get(id);
      const task = planned ? after(planned) : found.get(id)!;
      if (live(task) && task.projectId === project.id) refuse("project_not_empty");
    }
  }
}

async function readTrashed(read: Reader): Promise<TrashedItem[]> {
  const rows = await read
    .select({
      id: projects.id,
      title: projects.name,
      color: projects.color,
      version: projects.version,
      deletedAt: projects.deletedAt,
    })
    .from(projects)
    .where(isNotNull(projects.deletedAt));
  // Nothing takes a project along.
  return rows.map((row) => ({ ...row, trashedWith: null, previousId: null }));
}

export const projectKind = {
  table: projects,
  load: (read: Reader, ids: string[]) =>
    read.select().from(projects).where(isAnyOf(projects.id, ids)),
  titleField: "name",
  history: { hidden: ["archivedAt"] },
  list: { table: projects, fields: [], of: () => undefined },
  undo: { check },
  trash: { read: readTrashed },
} satisfies KindDescription;

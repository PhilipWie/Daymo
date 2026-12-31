// Tasks: subtasks, projects, tags and repeating tasks.
import { and, asc, isNotNull, or, sql } from "drizzle-orm";

import { tasks, taskTags, timeBlocks } from "../../db/schema";

import type { Change } from "../change";
import { positionIn, positionNear } from "../position";
import { isAnyOf, selectTasks, taskList, type Reader } from "../queries";
import { isWholeItem, plain, same, type ChangedItem, type Snapshot } from "../snapshot";

import {
  after,
  changes,
  columnValues,
  live,
  NOW,
  refuse,
  type ItemKind,
  type KindDescription,
  type KindPlan,
  type Plan,
  type Planned,
  type TrashedItem,
} from "./kind";
import { projectKind } from "./project";

const load = (read: Reader, ids: string[]) => selectTasks(read, isAnyOf(tasks.id, ids));

const listOf = (item: Snapshot) =>
  taskList(item.parentId as string | null, item.projectId as string | null);

/** What taking back the creation of a task writes. */
function creation(rows: ChangedItem[]) {
  // What goes into the trash as a whole.
  const going = new Set(rows.filter((row) => isWholeItem(row, rows)).map((row) => row.id));
  const reopened = new Set(
    rows.filter((row) => row.action === "complete").map((row) => row.id),
  );
  // Previous occurrences that get their former next one back.
  const reclaimed = new Set(
    rows.flatMap(({ before, after }) =>
      before && after && !same(before.previousId, after.previousId) ? [before.previousId] : [],
    ),
  );

  return (now: Snapshot): Snapshot => {
    // It goes into the trash. What goes with its parent or project becomes one
    // group with it.
    const values: Snapshot = { deletedAt: NOW };
    const group = [now.parentId, now.projectId] as string[];
    let cause = group.find((other) => going.has(other)) ?? null;
    const previousId = now.previousId as string | null | undefined;
    if (previousId && reclaimed.has(previousId)) {
      // The link goes back to the task that had it before.
      values.previousId = null;
    } else if (previousId && reopened.has(previousId)) {
      // Taken back, as when the previous occurrence is reopened.
      cause ??= previousId;
    }
    values.trashedWith = cause;
    return values;
  };
}

const structural = (item: Planned) =>
  ["parentId", "projectId", "status", "deletedAt", "trashedWith"].some((name) =>
    changes(item, name),
  );

/**
 * Looks at the tasks as they will be, and refuses what the services would not
 * allow. Subtasks follow their parent, as when it is moved.
 */
async function check(read: Reader, plan: Plan) {
  const known = new Map<string, Snapshot>();
  async function remember(kind: "task" | "project", ids: unknown[]) {
    const wanted = ids.filter((id): id is string => !!id && !known.has(id as string));
    if (wanted.length === 0) return;
    const unique = [...new Set(wanted)];
    const found =
      kind === "task" ? await load(read, unique) : await projectKind.load(read, unique);
    for (const item of found) known.set(item.id, plain(item));
  }
  const final = (id: string): Snapshot | undefined => {
    const planned = plan.task.updates.get(id) ?? plan.project.updates.get(id);
    return planned ? after(planned) : known.get(id);
  };
  const taskOf = (id: string) => {
    const item = plan.task.updates.get(id);
    if (item) return item;
    const current = known.get(id)!;
    return { id, action: "move", current, values: {} } satisfies Planned as Planned;
  };

  const ownChanges = [...plan.task.updates.values()].filter(structural);
  const changedIds = ownChanges.map((item) => item.id);

  // The subtasks of the tasks that change.
  if (changedIds.length > 0) {
    const children = await read
      .select({ id: tasks.id })
      .from(tasks)
      .where(isAnyOf(tasks.parentId, changedIds));
    await remember(
      "task",
      children.map((child) => child.id),
    );
    for (const { id } of children) {
      const child = taskOf(id);
      const parentId = after(child).parentId as string | null;
      const parent = parentId ? plan.task.updates.get(parentId) : undefined;
      if (!parent) continue;
      const target = after(parent);
      const own = plan.task.updates.has(id) && structural(child);
      if (changes(parent, "projectId") && !("projectId" in child.values)) {
        if (after(child).projectId !== target.projectId) {
          child.values.projectId = target.projectId;
          plan.task.updates.set(id, child);
        }
      }
      if (changes(parent, "parentId") && target.parentId) {
        if (live(after(child))) refuse("has_subtasks");
        // In the trash it would be a second level. It becomes a normal task.
        child.values.parentId = null;
        child.place = null;
        plan.task.updates.set(id, child);
      }
      if (own || !live(after(child))) continue;
      if (changes(parent, "deletedAt") && !live(target)) refuse("has_subtasks");
      const completes = changes(parent, "status") && target.status === "completed";
      if (completes && after(child).status === "open") refuse("open_subtask");
    }
  }

  for (const item of ownChanges) {
    const task = after(item);
    const parentId = task.parentId as string | null;
    const projectId = task.projectId as string | null;
    await remember("task", [parentId, task.trashedWith]);
    await remember("project", [projectId, task.trashedWith]);

    if (parentId) {
      const parent = final(parentId) ?? refuse("parent_gone");
      if (parent.parentId) refuse("parent_is_subtask");
      if (live(task)) {
        if (!live(parent)) refuse("parent_in_trash");
        if (task.status === "open" && parent.status === "completed") refuse("parent_completed");
      }
      const relisted = changes(item, "parentId") || changes(item, "projectId");
      if (relisted && parent.projectId !== projectId) refuse("project_differs_from_parent");
    }
    if (projectId) {
      const project = final(projectId) ?? refuse("project_gone");
      if (live(task) && project.deletedAt) refuse("project_in_trash");
    }
    // An occurrence that was taken back names the one it follows, which lives.
    const withdrawn = task.trashedWith === task.previousId;
    if (task.trashedWith && changes(item, "trashedWith") && !withdrawn) {
      const cause = final(task.trashedWith as string);
      if (!cause?.deletedAt) refuse("trash_group_changed");
    }
  }

  for (const item of plan.task.updates.values()) {
    const task = after(item);
    const touches = (...names: string[]) => names.some((name) => changes(item, name));
    if (touches("dueDate", "dueTime") && task.dueTime && !task.dueDate) {
      refuse("due_time_without_date");
    }
    if (touches("recurrenceRule", "dueDate", "parentId") && task.recurrenceRule) {
      if (!task.dueDate) refuse("recurrence_without_date");
      if (task.parentId) refuse("recurrence_on_subtask");
    }
  }
  await checkOccurrences(read, plan);
  await checkPlanned(read, plan);
}

/**
 * A task that was planned since it was created is not taken away, with its time
 * blocks. Blocks that the same undo removes do not count.
 */
async function checkPlanned(read: Reader, plan: Plan) {
  const going = [...plan.task.updates.values()]
    .filter((item) => item.whole && live(item.current) && !live(after(item)))
    .map((item) => item.id);
  if (going.length === 0) return;
  const blocks = await read
    .select({ id: timeBlocks.id })
    .from(timeBlocks)
    .where(isAnyOf(timeBlocks.taskId, going));
  const removed = new Set(plan.time_block.removed);
  if (blocks.some(({ id }) => !removed.has(id))) refuse("task_planned");
}

/** A task has one next occurrence, so a link must be free before it goes back. */
async function checkOccurrences(read: Reader, plan: Plan) {
  const wanted = [...plan.task.updates.values()].flatMap((item) =>
    changes(item, "previousId") && item.values.previousId
      ? [{ id: item.id, previousId: item.values.previousId as string }]
      : [],
  );
  if (wanted.length === 0) return;
  const holders = await read
    .select({ id: tasks.id, previousId: tasks.previousId })
    .from(tasks)
    .where(
      isAnyOf(
        tasks.previousId,
        wanted.map((link) => link.previousId),
      ),
    );
  for (const holder of holders) {
    const planned = plan.task.updates.get(holder.id);
    const keeps = !planned || after(planned).previousId === holder.previousId;
    if (keeps && wanted.some((link) => link.previousId === holder.previousId)) {
      refuse("occurrence_exists");
    }
  }
}

async function apply(change: Change, updates: KindPlan["updates"]) {
  const { read } = change;
  // Tasks without a parent first: of the tasks that an action brings back, the
  // next occurrence is the first in the history, before its subtasks.
  const level = (task: Planned) => (after(task).parentId ? 1 : 0);
  const planned = [...updates.values()].sort((a, b) => level(a) - level(b));
  // First out of their parents and series, so that no step in between has two
  // levels, or two next occurrences.
  for (const task of planned) {
    for (const link of ["parentId", "previousId"] as const) {
      if (task.current[link] && changes(task, link)) {
        await change.update(task.action, "task", [task.id], { [link]: null });
        task.current = { ...task.current, [link]: null };
      }
    }
  }

  // Tasks that get the same values are written together: a change can have
  // thousands of them, and the lock is held until the last one.
  const groups = new Map<string, { task: Planned; values: object; ids: string[] }>();
  for (const task of planned) {
    const values = columnValues(tasks, task, change.now);
    if (task.place === undefined) {
      const names = Object.keys(values).sort();
      const key = JSON.stringify([task.action, names.map((name) => [name, task.values[name]])]);
      const group = groups.get(key);
      if (group) group.ids.push(task.id);
      else groups.set(key, { task, values, ids: [task.id] });
    } else {
      const final = after(task);
      const list = taskList(final.parentId as string | null, final.projectId as string | null);
      values.position =
        task.place === null
          ? (await positionIn(read, tasks, list, { id: task.id }))!
          : await positionNear(read, tasks, list, task.id, task.place);
      await change.update(task.action, "task", [task.id], values);
    }
  }
  for (const { task, values, ids } of groups.values()) {
    await change.update(task.action, "task", ids, values);
  }

  for (const task of planned) {
    if (task.values.tagIds) {
      await change.setTaskTags(task.action, task.id, task.values.tagIds as string[]);
    }
  }
}

async function readTrashed(read: Reader): Promise<TrashedItem[]> {
  return read
    .select({
      id: tasks.id,
      title: tasks.title,
      version: tasks.version,
      deletedAt: tasks.deletedAt,
      projectId: tasks.projectId,
      parentId: tasks.parentId,
      trashedWith: tasks.trashedWith,
      previousId: tasks.previousId,
    })
    .from(tasks)
    .where(isNotNull(tasks.deletedAt));
}

/**
 * What else refers to a task or project that is deleted stays, without the
 * reference: a task that was put into the trash on its own earlier becomes a
 * normal task, or one of the Inbox, and a later occurrence follows none.
 */
async function detach(change: Change, going: Record<ItemKind, string[]>) {
  const { read } = change;
  const { task: taskIds, project: projectIds } = going;
  const goingProjects = new Set(projectIds);
  const goingTasks = new Set(taskIds);
  const staying = await read
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        or(isAnyOf(tasks.parentId, taskIds), isAnyOf(tasks.projectId, projectIds)),
        sql`not (${isAnyOf(tasks.id, taskIds)})`,
      ),
    )
    .orderBy(asc(tasks.position), asc(tasks.id));
  for (const { id } of staying) {
    const task = (await load(read, [id]))[0]!;
    const parentId = task.parentId && goingTasks.has(task.parentId) ? null : task.parentId;
    const projectId = task.projectId && goingProjects.has(task.projectId) ? null : task.projectId;
    const position = (await positionIn(read, tasks, taskList(parentId, projectId), { id }))!;
    await change.update("move", "task", [id], { parentId, projectId, position });
  }
  // Here and not by the foreign key, so that the history has it.
  const followers = await read
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(isAnyOf(tasks.previousId, taskIds), sql`not (${isAnyOf(tasks.id, taskIds)})`));
  await change.update(
    "update",
    "task",
    followers.map((task) => task.id),
    { previousId: null },
  );
}

export const taskKind = {
  table: tasks,
  load,
  titleField: "title",
  references: { projectId: "project", parentId: "task", tagIds: "tag" },
  history: {
    hidden: ["trashedWith", "previousId", "completedAt"],
    defaults: { status: "open", priority: "none" },
    // A new series starts on its due date, which says it already.
    hiddenWhenNew: ["recurrenceStart"],
    listedLast: true,
    taskList: (item) => item.projectId as string | null,
  },
  list: { table: tasks, fields: ["parentId", "projectId"], of: listOf },
  links: [{ table: taskTags, column: taskTags.taskId }],
  undo: { creation, check, apply },
  trash: { read: readTrashed, detach },
} satisfies KindDescription;

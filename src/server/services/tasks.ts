import { and, asc, eq, isNull, or } from "drizzle-orm";

import {
  createTaskSchema,
  itemIdSchema,
  listTasksSchema,
  moveTaskSchema,
  updateTaskSchema,
  versionSchema,
} from "../../lib/task-input";
import { parseRule } from "../../lib/recurrence/rule";
import { getDb, type Database } from "../db/client";
import { tags, tasks } from "../db/schema";

import { changeItem, runChange, type Author, type Change } from "./change";
import { repeatTask, separateTies, withdrawNext, type NextOccurrence } from "./occurrences";
import { isPlacedAfter, positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import {
  isAnyOf,
  loadItem,
  loadItems,
  notTrashed,
  selectTasks,
  type Reader,
  type Task,
} from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type Invalid,
  type ReadResult,
  type WriteResult,
} from "./results";

/** The list of a task: the subtasks of its parent, else a project or the Inbox. */
function list(parentId: string | null, projectId: string | null) {
  if (parentId) return eq(tasks.parentId, parentId);
  return and(
    isNull(tasks.parentId),
    projectId ? eq(tasks.projectId, projectId) : isNull(tasks.projectId),
  );
}

const ids = async (read: Reader, where: ReturnType<typeof and>) =>
  (await read.select({ id: tasks.id }).from(tasks).where(where)).map((row) => row.id);

async function liveProject(read: Reader, id: string) {
  const project = await loadItem(read, "project", id);
  return project && !project.deletedAt ? project : undefined;
}

/** The task that can get a subtask, or why it cannot. */
async function parentFor(read: Reader, id: string): Promise<Task | Invalid> {
  const parent = await loadItem(read, "task", id);
  if (!parent || parent.deletedAt) return invalid("parent_not_found");
  return parent.parentId ? invalid("parent_is_subtask") : parent;
}

// Reopening a repeating task also takes back the next occurrence.
async function reopen(change: Change, id: string): Promise<NextOccurrence | null> {
  const task = (await loadItem(change.read, "task", id))!;
  if (task.status === "open") return null;
  await change.update("reopen", "task", [id], { status: "open", completedAt: null });
  return withdrawNext(change, task);
}

// A completed task has no open subtasks, so an open one reopens its parent.
async function reopenParent(change: Change, id: string) {
  const task = (await loadItem(change.read, "task", id))!;
  if (!task.parentId || task.status !== "open") return null;
  return reopen(change, task.parentId);
}

/** Why the task cannot have this rule, and the date that the rule counts from. */
function recurrence(
  values: { recurrenceRule?: string | null },
  task: { dueDate: string | null; parentId: string | null },
  current?: Task,
) {
  let rule = values.recurrenceRule;
  // Removing the date also removes the rule.
  if (rule === undefined && !task.dueDate) rule = null;
  // Nothing to change: the rule and its start stay.
  if (rule === undefined || (rule !== null && rule === current?.recurrenceRule && task.dueDate)) {
    return { values: {} };
  }
  if (rule === null) return { values: { recurrenceRule: null, recurrenceStart: null } };
  if (!task.dueDate) return invalid("recurrence_without_date");
  if (task.parentId) return invalid("recurrence_on_subtask");
  const parsed = parseRule(rule);
  if ("rule" in parsed && parsed.rule.until && parsed.rule.until < task.dueDate) {
    return invalid("recurrence_ends_before_start");
  }
  return { values: { recurrenceRule: rule, recurrenceStart: task.dueDate } };
}

export type CompletionResult = WriteResult<Task> & {
  /** What happened to the next occurrence of a repeating task, if anything. */
  nextOccurrence?: NextOccurrence;
};

const withNext = (result: WriteResult<Task>, next: NextOccurrence | null): CompletionResult =>
  result.status === "ok" && next ? { ...result, nextOccurrence: next } : result;

export async function createTask(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const { data, failure } = parse(createTaskSchema, input);
  if (failure) return failure;
  const { tagIds, parentId, ...values } = data;
  if (values.dueTime && !values.dueDate) return invalid("due_time_without_date");
  const repeats = recurrence(values, { dueDate: values.dueDate, parentId });
  if ("status" in repeats) return repeats;

  return runChange(by, db, async (change) => {
    let projectId = values.projectId ?? null;
    if (parentId) {
      const parent = await parentFor(change.read, parentId);
      if (parent.status === "invalid") return parent;
      const parentProject = parent.projectId;
      if (values.projectId !== undefined && values.projectId !== parentProject) {
        return invalid("project_differs_from_parent");
      }
      projectId = parentProject;
    } else if (projectId && !(await liveProject(change.read, projectId))) {
      return invalid("project_not_found");
    }
    const found = tagIds.length
      ? await change.read.select({ id: tags.id }).from(tags).where(isAnyOf(tags.id, tagIds))
      : [];
    if (found.length !== tagIds.length) return invalid("tag_not_found");

    const position = (await positionIn(change.read, tasks, list(parentId, projectId), {}))!;
    const id = await change.insert("task", {
      ...values,
      ...repeats.values,
      projectId,
      parentId,
      position,
    });
    await change.setTaskTags("create", id, tagIds);
    await reopenParent(change, id);
    return ok((await loadItem(change.read, "task", id))!);
  });
}

export async function updateTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(updateTaskSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { expectedVersion, ...values } = data;

  const target = { entity: "task" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, task) => {
    const dueDate = values.dueDate === undefined ? task.dueDate : values.dueDate;
    let dueTime = values.dueTime;
    if (dueTime === undefined) dueTime = dueDate ? task.dueTime : null;
    if (dueTime && !dueDate) return invalid("due_time_without_date");
    const repeats = recurrence(values, { dueDate, parentId: task.parentId }, task);
    if ("status" in repeats) return repeats;
    await change.update("update", "task", [task.id], { ...values, ...repeats.values, dueTime });
  });
}

/** Also completes the open subtasks, and creates the next occurrence. */
export async function completeTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  let next: NextOccurrence | null = null;
  const target = { entity: "task" as const, id: item.data, ...data };
  const result = await changeItem(by, db, target, async (change, task) => {
    if (task.status === "completed") return;
    const open = await ids(
      change.read,
      and(eq(tasks.parentId, task.id), eq(tasks.status, "open"), notTrashed(tasks)),
    );
    await change.update("complete", "task", [task.id, ...open], {
      status: "completed",
      completedAt: change.now,
    });
    next = await repeatTask(change, task);
  });
  return withNext(result, next);
}

/** Reopening a subtask also reopens its parent, but not the other way round. */
export async function reopenTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  let next: NextOccurrence | null = null;
  const target = { entity: "task" as const, id: item.data, ...data };
  const result = await changeItem(by, db, target, async (change, task) => {
    if (task.status === "open") return;
    next = await reopen(change, task.id);
    next ??= await reopenParent(change, task.id);
  });
  return withNext(result, next);
}

/** Changes the order, the project or the parent. See `moveTaskSchema`. */
export async function moveTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(moveTaskSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { after, expectedVersion } = data;

  const target = { entity: "task" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, task) => {
    const { read } = change;
    let parentId = data.parentId;
    if (parentId === undefined) parentId = data.projectId === undefined ? task.parentId : null;
    let projectId = data.projectId === undefined ? task.projectId : data.projectId;

    if (parentId) {
      if (parentId === task.id) return invalid("parent_is_itself");
      const parent = await parentFor(read, parentId);
      if (parent.status === "invalid") return parent;
      const parentProject = parent.projectId;
      if (data.projectId !== undefined && data.projectId !== parentProject) {
        return invalid("project_differs_from_parent");
      }
      projectId = parentProject;
      if (task.recurrenceRule) return invalid("recurring_task_to_subtask");
    } else if (projectId && !(await liveProject(read, projectId))) {
      return invalid("project_not_found");
    }

    const target = list(parentId, projectId);
    const stays = parentId === task.parentId && projectId === task.projectId;
    let position = task.position;
    if (after === task.id) return invalid("sibling_not_found");
    if (after) await separateTies(change, target, after, task.id);
    const keep =
      stays && (after === undefined || (await isPlacedAfter(read, tasks, target, task.id, after)));
    if (!keep) {
      const computed = await positionIn(read, tasks, target, { id: task.id, after });
      if (computed === null) return invalid("sibling_not_found");
      position = computed;
    }

    if (parentId && !task.parentId) {
      const subtasks = await loadItems(read, "task", await ids(read, eq(tasks.parentId, task.id)));
      if (subtasks.some((subtask) => !subtask.deletedAt)) return invalid("has_subtasks");
      // Subtasks in the trash would be a second level. They become normal tasks.
      for (const subtask of subtasks) {
        const end = await positionIn(read, tasks, list(null, subtask.projectId), {});
        await change.update("move", "task", [subtask.id], { parentId: null, position: end! });
      }
    }
    await change.update("move", "task", [task.id], { parentId, projectId, position });
    // All subtasks follow their parent, also those in the trash.
    await change.update("move", "task", await ids(read, eq(tasks.parentId, task.id)), {
      projectId,
    });
    await reopenParent(change, task.id);
  });
}

/** Also takes the subtasks into the trash. */
export async function trashTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = { entity: "task" as const, id: item.data, ...data, withTrashed: true };

  return changeItem(by, db, target, async (change, task) => {
    if (task.deletedAt) return;
    const subtasks = await ids(change.read, and(eq(tasks.parentId, task.id), notTrashed(tasks)));
    await change.update("trash", "task", [task.id], { deletedAt: change.now });
    await change.update("trash", "task", subtasks, {
      deletedAt: change.now,
      trashedWith: task.id,
    });
  });
}

/**
 * Restores a task and the subtasks that went into the trash with it. Without its
 * project it goes into the Inbox, without its parent it becomes a normal task.
 */
export async function restoreTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<Task>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = { entity: "task" as const, id: item.data, ...data, withTrashed: true };

  return changeItem(by, db, target, async (change, task) => {
    if (!task.deletedAt) return;
    const { read } = change;
    const parent = task.parentId ? await loadItem(read, "task", task.parentId) : undefined;
    const parentId = parent && !parent.deletedAt ? parent.id : null;
    let projectId = parentId ? parent!.projectId : task.projectId;
    if (projectId && !(await liveProject(read, projectId))) projectId = null;

    const moved = parentId !== task.parentId || projectId !== task.projectId;
    const position = moved
      ? (await positionIn(read, tasks, list(parentId, projectId), { id: task.id }))!
      : task.position;
    await change.update("restore", "task", [task.id], {
      deletedAt: null,
      trashedWith: null,
      parentId,
      projectId,
      position,
    });

    // Taken along by this task, or by the same project as this task.
    const together = await ids(
      read,
      and(
        eq(tasks.parentId, task.id),
        or(
          eq(tasks.trashedWith, task.id),
          task.trashedWith ? eq(tasks.trashedWith, task.trashedWith) : undefined,
        ),
      ),
    );
    await change.update("restore", "task", together, { deletedAt: null, trashedWith: null });
    await change.update("move", "task", await ids(read, eq(tasks.parentId, task.id)), {
      projectId,
    });
    await reopenParent(change, task.id);
  });
}

export async function getTask(
  _by: Author,
  id: string,
  db: Database = getDb(),
): Promise<ReadResult<Task>> {
  const item = parse(itemIdSchema, id);
  if (item.failure) return item.failure;
  return withoutQueryDetails(async () => {
    const task = await loadItem(db, "task", item.data);
    return task && !task.deletedAt ? ok(task) : notFound;
  });
}

/** The top level of a project or of the Inbox, or the subtasks of a task, in order. */
export async function listTasks(
  _by: Author,
  filter: unknown,
  db: Database = getDb(),
): Promise<ReadResult<Task[]>> {
  const { data, failure } = parse(listTasksSchema, filter);
  if (failure) return failure;
  return withoutQueryDetails(async () => {
    const where = "parentId" in data ? list(data.parentId, null) : list(null, data.projectId);
    const order = [asc(tasks.position), asc(tasks.id)];
    return ok(await selectTasks(db, and(where, notTrashed(tasks)), ...order));
  });
}

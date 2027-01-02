import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { instantOf, today } from "../../lib/due-date";
import { listDueTasksSchema } from "../../lib/event-input";
import {
  createTaskSchema,
  itemIdSchema,
  listAllTasksSchema,
  listTasksByStatusSchema,
  listTasksSchema,
  maxTagsPerTask,
  moveTaskSchema,
  updateTaskSchema,
  versionSchema,
} from "../../lib/task-input";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { parseRule } from "../../lib/recurrence/rule";
import { getDb, type Database } from "../db/client";
import { projects, tasks, timeBlocks } from "../db/schema";

import type { Author } from "./actor";
import { changeItem, runChange, type Change } from "./change";
import { maxListedEntries } from "./events";
import {
  knownNext,
  knownNoNext,
  repeatTask,
  separateTies,
  withdrawNext,
  type NextOccurrence,
  type NoNext,
} from "./occurrences";
import { isPlacedAfter, positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import {
  idOfAnotherKind,
  inHistory,
  isAnyOf,
  loadItem,
  loadItems,
  notTrashed,
  selectTasks,
  taskList as list,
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
import { readTimeZone } from "./user-settings";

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
  restart = false,
) {
  let rule = values.recurrenceRule;
  // Removing the date also removes the rule.
  if (rule === undefined && !task.dueDate) rule = null;
  // Nothing to change: the rule and its start stay, unless the series restarts.
  if (rule === undefined || (rule !== null && rule === current?.recurrenceRule && task.dueDate)) {
    if (!restart || !current?.recurrenceRule || !task.dueDate) return { values: {} };
    rule = current.recurrenceRule;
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
  /** The completed task repeats, and its series has no further date. */
  seriesEnded?: true;
  /** The completed task has a rule that cannot be calculated. */
  ruleUnsupported?: true;
};

const withNext = (result: WriteResult<Task>, next: NextOccurrence | null): CompletionResult =>
  result.status === "ok" && next ? { ...result, nextOccurrence: next } : result;

/**
 * The checks and writes of `createTask` within a change that other writes can be
 * part of. `onNext` hears what a new subtask took back of its parent.
 */
export async function insertTask(
  change: Change,
  data: z.output<typeof createTaskSchema>,
  onNext: (next: NextOccurrence | null) => void = () => {},
) {
  const { id: givenId, tagIds, tagNames, subtasks, parentId, ...values } = data;
  if (values.dueTime && !values.dueDate) return invalid("due_time_without_date");
  const repeats = recurrence(values, { dueDate: values.dueDate, parentId });
  if ("status" in repeats) return repeats;

  if (givenId) {
    const existing = await loadItem(change.read, "task", givenId);
    if (existing) return existing.deletedAt ? notFound : ok(existing);
    if (await inHistory(change.read, "task", givenId)) return notFound;
  }
  const newIds = [givenId, ...subtasks.map((subtask) => subtask.id)].flatMap((id) => id ?? []);
  if (await idOfAnotherKind(change.read, "task", newIds)) {
    return invalid("invalid_input", { fields: ["id"] });
  }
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
  if (parentId && subtasks.length > 0) return invalid("parent_is_subtask");
  const subtaskIds = subtasks.flatMap((subtask) => subtask.id?.toLowerCase() ?? []);
  if (new Set([...subtaskIds, givenId?.toLowerCase()]).size !== subtaskIds.length + 1) {
    return invalid("subtask_id_taken");
  }
  for (const id of subtaskIds) {
    if (await loadItem(change.read, "task", id)) return invalid("subtask_id_taken");
  }
  const allTags = await change.resolveTags(tagIds, tagNames);
  if (!allTags) return invalid("tag_not_found");
  if (allTags.length > maxTagsPerTask) return invalid("invalid_input", { fields: ["tagNames"] });

  const position = (await positionIn(change.read, tasks, list(parentId, projectId), {}))!;
  const given = givenId ? { id: givenId } : {};
  const id = await change.insert("task", {
    ...values,
    ...repeats.values,
    ...given,
    projectId,
    parentId,
    position,
  });
  await change.setTaskTags("create", id, allTags);
  let order = 0;
  for (const subtask of subtasks) {
    await change.insert("task", {
      ...(subtask.id ? { id: subtask.id } : {}),
      title: subtask.title,
      projectId,
      parentId: id,
      position: String(++order),
    });
  }
  onNext(await reopenParent(change, id));
  return ok((await loadItem(change.read, "task", id))!);
}

/**
 * With the `id` of a task that exists, this returns that task as it is and
 * writes nothing: it is the same request again. If that task is in the trash, it
 * is not found, like for every other action on it, and so is one that was deleted
 * for good. Creating never restores.
 */
export async function createTask(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { data, failure } = parse(createTaskSchema, input);
  if (failure) return failure;

  // A new subtask reopens its completed parent.
  let next: NextOccurrence | null = null;
  const result = await runChange(by, db, (change) =>
    insertTask(change, data, (found) => (next = found)),
  );
  if (result.status === "ok" && !result.changeId && result.value.parentId) {
    // The same request again. Only what the first one took back is said again.
    const known = await knownNext(db, result.value.parentId);
    if (known?.outcome === "trashed") next = known;
  }
  return withNext(result, next);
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
  const { expectedVersion, ...rest } = data;

  const target = { entity: "task" as const, id: item.data, expectedVersion };
  return changeItem(by, db, target, (change, task) => writeUpdate(change, task, rest));
}

/** The checks and writes of `updateTask` within a change that other writes can be part of. */
export async function writeUpdate(
  change: Change,
  task: Task,
  data: Omit<z.output<typeof updateTaskSchema>, "expectedVersion">,
): Promise<Invalid | void> {
  const { projectId, tagIds, tagNames, restartSeries, ...values } = data;
  const moves = projectId !== undefined && projectId !== task.projectId;
  if (moves && task.parentId) return invalid("project_differs_from_parent");
  if (moves && projectId && !(await liveProject(change.read, projectId))) {
    return invalid("project_not_found");
  }
  const dueDate = values.dueDate === undefined ? task.dueDate : values.dueDate;
  let dueTime = values.dueTime;
  if (dueTime === undefined) dueTime = dueDate ? task.dueTime : null;
  if (dueTime && !dueDate) return invalid("due_time_without_date");
  let allTags: string[] | undefined;
  if (tagIds || tagNames) {
    const found = await change.resolveTags(tagIds ?? [], tagNames ?? []);
    if (!found) return invalid("tag_not_found");
    if (found.length > maxTagsPerTask) return invalid("invalid_input", { fields: ["tagNames"] });
    allTags = found;
  }
  const repeats = recurrence(values, { dueDate, parentId: task.parentId }, task, restartSeries);
  if ("status" in repeats) return repeats;
  await change.update("update", "task", [task.id], { ...values, ...repeats.values, dueTime });
  if (moves) await move(change, task, { projectId });
  if (allTags) await change.setTaskTags("update", task.id, allTags);
}

/**
 * Also completes the open subtasks, and creates the next occurrence. On a task
 * that is already completed it writes nothing, and only tells about the next one.
 */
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
  let none: NoNext | null = null;
  const target = {
    entity: "task" as const,
    id: item.data,
    ...data,
    done: (task: Task) => task.status === "completed",
  };
  const result = await changeItem(by, db, target, async (change, task) => {
    const open = await ids(
      change.read,
      and(eq(tasks.parentId, task.id), eq(tasks.status, "open"), notTrashed(tasks)),
    );
    await change.update("complete", "task", [task.id, ...open], {
      status: "completed",
      completedAt: change.now,
    });
    const repeated = await repeatTask(by, change, task);
    if (typeof repeated === "string") none = repeated;
    else next = repeated;
  });
  // The same request again: what is known about the next occurrence by now.
  if (result.status === "ok" && !result.changeId) {
    next = await knownNext(db, result.value.id);
    none = await knownNoNext(by, db, result.value);
  }
  if (result.status !== "ok" || !none) return withNext(result, next);
  return none === "ended"
    ? { ...result, seriesEnded: true }
    : { ...result, ruleUnsupported: true };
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
  const target = {
    entity: "task" as const,
    id: item.data,
    ...data,
    done: (task: Task) => task.status === "open",
  };
  const result = await changeItem(by, db, target, async (change, task) => {
    next = await reopen(change, task.id);
    next ??= await reopenParent(change, task.id);
  });
  if (result.status === "ok" && !result.changeId) {
    // Reopening a subtask concerns the next occurrence of its parent.
    next = await knownNext(db, result.value.parentId ?? result.value.id);
  }
  return withNext(result, next);
}

type Placement = { parentId?: string | null; projectId?: string | null; after?: string | null };

/** The one way to change the order, the project or the parent of a task. */
async function move(
  change: Change,
  task: Task,
  data: Placement,
  /** Told what reopening a completed parent did to its next occurrence. */
  reopened?: (next: NextOccurrence | null) => void,
): Promise<Invalid | undefined> {
  const { after } = data;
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
    stays &&
    (after === undefined || (await isPlacedAfter(read, tasks, target, task.id, after)));
  if (!keep) {
    const computed = await positionIn(read, tasks, target, { id: task.id, after });
    if (computed === null) return invalid("sibling_not_found");
    position = computed;
  }

  if (parentId && !task.parentId) {
    const subtasks = await loadItems(
      read,
      "task",
      await ids(read, eq(tasks.parentId, task.id)),
    );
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
  reopened?.(await reopenParent(change, task.id));
}

/** Changes the order, the project or the parent. See `moveTaskSchema`. */
export async function moveTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<CompletionResult> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(moveTaskSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { expectedVersion, ...placement } = data;

  const target = { entity: "task" as const, id: item.data, expectedVersion };

  let next: NextOccurrence | null = null;
  const result = await changeItem(by, db, target, (change, task) =>
    move(change, task, placement, (reopened) => (next = reopened)),
  );
  return withNext(result, next);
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
  const target = {
    entity: "task" as const,
    id: item.data,
    ...data,
    withTrashed: true,
    done: (task: Task) => !!task.deletedAt,
  };

  return changeItem(by, db, target, async (change, task) => {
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
): Promise<CompletionResult> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = {
    entity: "task" as const,
    id: item.data,
    ...data,
    withTrashed: true,
    done: (task: Task) => !task.deletedAt,
  };

  let next: NextOccurrence | null = null;
  const result = await changeItem(by, db, target, async (change, task) => {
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
    next = await reopenParent(change, task.id);
  });
  return withNext(result, next);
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

export type TasksByStatus = {
  /** In their stored order. */
  open: Task[];
  /** The most recently completed ones, newest first. */
  completed: Task[];
  /** All completed tasks, also those that the limit leaves out. */
  completedTotal: number;
  /** The subtasks of all tasks above, in their stored order. */
  subtasks: Task[];
};

/** The top level of a project or of the Inbox, open and completed apart. */
export async function listTasksByStatus(
  _by: Author,
  filter: unknown,
  db: Database = getDb(),
): Promise<ReadResult<TasksByStatus>> {
  const { data, failure } = parse(listTasksByStatusSchema, filter);
  if (failure) return failure;
  const inList = and(list(null, data.projectId), notTrashed(tasks));

  const order = [asc(tasks.position), asc(tasks.id)];
  const result = await readTopLevel(db, inList, order, data.completedLimit);
  if (result.status !== "ok") return result;
  // A list without a limit has nothing left out.
  const { open, completed, completedTotal, subtasks } = result.value;
  return ok({ open, completed, completedTotal, subtasks });
}

/**
 * The top level of the Inbox and of all projects that are not archived, the open
 * tasks by due date and time (without one last), priority and creation. `more`
 * says that there are open tasks beyond the limit.
 */
export async function listAllTasks(
  _by: Author,
  filter: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<TasksByStatus & { more: boolean }>> {
  const { data, failure } = parse(listAllTasksSchema, filter);
  if (failure) return failure;
  const active = db
    .select({ id: projects.id })
    .from(projects)
    .where(and(isNull(projects.archivedAt), notTrashed(projects)));
  const listed = and(
    isNull(tasks.parentId),
    or(isNull(tasks.projectId), inArray(tasks.projectId, active)),
    notTrashed(tasks),
  );
  const order = [
    asc(tasks.dueDate),
    asc(tasks.dueTime),
    desc(tasks.priority),
    asc(tasks.createdAt),
    asc(tasks.id),
  ];

  return readTopLevel(db, listed, order, data.completedLimit, data.openLimit);
}

const todaySchema = z.strictObject({ now: z.date().optional() });

/**
 * The top level of what matters today in the zone of the user, without the trash
 * and archived projects. Open: the task or one of its subtasks is overdue, due
 * today or planned today, or a subtask was completed today. Planned today means a
 * block today that has not ended, or one that has ended with no due date and no
 * block after today. Completed: those completed today. `more` says that there are
 * open tasks beyond the limit.
 */
export async function listToday(
  by: Author,
  input: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<TasksByStatus & { more: boolean }>> {
  const { data, failure } = parse(todaySchema, input);
  if (failure) return failure;
  const now = data.now ?? new Date();
  // A stored name that this runtime does not know must not fail the read.
  const zone = parseTimeZone(await readTimeZone(by, db)) ?? defaultTimeZone;
  const day = today(now, zone);
  const first = instantOf(day, "00:00", zone);
  const next = instantOf(addDays(day, 1) ?? lastDate, "00:00", zone);
  const completedToday = (table: typeof tasks) =>
    and(gte(table.completedAt, first), lt(table.completedAt, next));
  // The task itself or one of its subtasks.
  const item = alias(tasks, "item") as unknown as typeof tasks;
  const block = (...conditions: SQL[]) =>
    db
      .select({ id: timeBlocks.id })
      .from(timeBlocks)
      .where(and(eq(timeBlocks.taskId, item.id), ...conditions));
  const ofToday = [lt(timeBlocks.startsAt, next), gt(timeBlocks.endsAt, first)];
  const planned = or(
    exists(block(...ofToday, gt(timeBlocks.endsAt, now))),
    // Ended: only if nothing later is arranged.
    and(
      isNull(item.dueDate),
      exists(block(...ofToday)),
      notExists(block(gte(timeBlocks.startsAt, next))),
    ),
  );
  const relevant = db
    .select({ id: item.id })
    .from(item)
    .where(
      and(
        or(eq(item.id, tasks.id), eq(item.parentId, tasks.id)),
        notTrashed(item),
        or(
          and(eq(item.status, "open"), or(lte(item.dueDate, day), planned)),
          completedToday(item),
        ),
      ),
    );
  const active = db
    .select({ id: projects.id })
    .from(projects)
    .where(and(isNull(projects.archivedAt), notTrashed(projects)));
  const listed = and(
    isNull(tasks.parentId),
    or(isNull(tasks.projectId), inArray(tasks.projectId, active)),
    notTrashed(tasks),
    or(and(eq(tasks.status, "open"), exists(relevant)), completedToday(tasks)),
  );
  const order = [asc(tasks.dueDate), asc(tasks.dueTime), asc(tasks.createdAt), asc(tasks.id)];
  return readTopLevel(db, listed, order, 200, 500);
}

/** One snapshot, so that no task is missing or listed twice. */
function readTopLevel(
  db: Database,
  listed: SQL | undefined,
  order: SQL[],
  completedLimit: number,
  openLimit?: number,
): Promise<ReadResult<TasksByStatus & { more: boolean }>> {
  const open = and(listed, eq(tasks.status, "open"));
  const completed = and(listed, eq(tasks.status, "completed"));

  return withoutQueryDetails(() =>
    db.transaction(
      async (tx) => {
        const [total] = await tx.select({ value: count() }).from(tasks).where(completed);
        const sorted = selectTasks(tx, open, ...order);
        // One more than asked for tells whether there are more.
        const found = await (openLimit ? sorted.limit(openLimit + 1) : sorted);
        const openTasks = found.slice(0, openLimit);
        const done = await selectTasks(
          tx,
          completed,
          desc(tasks.completedAt),
          desc(tasks.id),
        ).limit(completedLimit);
        const parents = [...openTasks, ...done].map((task) => task.id);
        const ofThem = and(isAnyOf(tasks.parentId, parents), notTrashed(tasks));
        return ok({
          open: openTasks,
          completed: done,
          completedTotal: total!.value,
          more: found.length > openTasks.length,
          subtasks: parents.length
            ? await selectTasks(tx, ofThem, asc(tasks.position), asc(tasks.id))
            : [],
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

/** A task or subtask as a calendar shows it on its due date. */
export type DueTask = Pick<
  Task,
  "id" | "title" | "priority" | "version" | "projectId" | "estimateMinutes"
> & {
  completed: boolean;
  /** It has a recurrence rule. */
  repeats: boolean;
  dueDate: string;
  /** `HH:MM:SS` */
  dueTime: string | null;
  /** Null in the Inbox, as is the colour. */
  projectName: string | null;
  projectColor: string | null;
  /** Only of a subtask. */
  parent?: { id: string; title: string };
};

/**
 * The open tasks and subtasks that are due from `from` to `to`, both included,
 * by date and time (without one first), with `completed` also the completed
 * ones. As `listAllTasks`, it leaves out the trash and archived projects.
 * Completed ones never make the range too large: they are left out first.
 */
export async function listDueTasks(
  _by: Author,
  input: unknown,
  db: Database = getDb(),
  { completed = false }: { completed?: boolean } = {},
): Promise<ReadResult<DueTask[]>> {
  const { data, failure } = parse(listDueTasksSchema, input);
  if (failure) return failure;
  return withoutQueryDetails(async () => {
    const parent = alias(tasks, "parent");
    const rows = await db
      .select({
        id: tasks.id,
        title: tasks.title,
        parentId: parent.id,
        parentTitle: parent.title,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        projectId: tasks.projectId,
        projectName: projects.name,
        projectColor: projects.color,
        priority: tasks.priority,
        version: tasks.version,
        estimateMinutes: tasks.estimateMinutes,
        completed: sql<boolean>`${tasks.status} = 'completed'`,
        repeats: sql<boolean>`${tasks.recurrenceRule} is not null`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(parent, and(eq(parent.id, tasks.parentId), notTrashed(parent as unknown as typeof tasks)))
      .where(
        and(
          completed ? undefined : eq(tasks.status, "open"),
          gte(tasks.dueDate, data.from),
          lte(tasks.dueDate, data.to),
          notTrashed(tasks),
          // Both are empty for the Inbox.
          isNull(projects.archivedAt),
          isNull(projects.deletedAt),
        ),
      )
      // Open ones first, so that the limit cuts off completed ones.
      .orderBy(
        sql`${tasks.status} = 'completed'`,
        asc(tasks.dueDate),
        sql`${tasks.dueTime} asc nulls first`,
        asc(tasks.id),
      )
      // One more says that there are too many, without reading them all.
      .limit(maxListedEntries + 1);
    const last = rows[maxListedEntries];
    if (last && !last.completed) return invalid("too_many_entries");
    const key = (task: (typeof rows)[number]) =>
      `${task.dueDate} ${task.dueTime ?? ""} ${task.id}`;
    const listed = rows.slice(0, maxListedEntries).sort((a, b) => (key(a) < key(b) ? -1 : 1));
    const found = listed.map(({ parentId, parentTitle, ...task }) =>
      parentId ? { ...task, parent: { id: parentId, title: parentTitle! } } : task,
    );
    // The range leaves out tasks without a date.
    return ok(found as DueTask[]);
  });
}

/** The open tasks of the Inbox, as its list shows them. */
export async function countInbox(_by: Author, db: Database = getDb()): Promise<ReadResult<number>> {
  return withoutQueryDetails(async () => {
    const where = and(list(null, null), eq(tasks.status, "open"), notTrashed(tasks));
    const [row] = await db.select({ value: count() }).from(tasks).where(where);
    return ok(row!.value);
  });
}

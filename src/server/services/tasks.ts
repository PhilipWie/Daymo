import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { instantOf, today } from "../../lib/due-date";
import {
  completionSchema,
  createTaskSchema,
  itemIdSchema,
  listAllTasksSchema,
  listTasksByStatusSchema,
  listTasksSchema,
  maxTagsPerTask,
  moveTaskSchema,
  occurrenceSchema,
  skipOccurrenceSchema,
  updateTaskSchema,
  versionSchema,
} from "../../lib/task-input";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import type { PlainDate } from "../../lib/format";
import { addDays, daysBetween, lastDate as lastDay } from "../../lib/recurrence/dates";
import {
  isCalculable,
  isDateOfSeries,
  nextDate,
  runningFrom,
  shownDate as shownDateOfSeries,
} from "../../lib/series";
import { occurrencesBetween } from "../../lib/recurrence/expand";
import { formatRule, parseRule } from "../../lib/recurrence/rule";
import { getDb, type Database } from "../db/client";
import { projects, tasks } from "../db/schema";

import type { Author } from "./actor";
import { changeItem, runChange, type Change } from "./change";
import { isPlacedAfter, positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import {
  idOfAnotherKind,
  isAnyOf,
  loadItem,
  loadItems,
  notEndedSeries,
  notTrashed,
  repeated,
  selectTasks,
  tagNamed,
  taskList as list,
  type Reader,
  type Task,
} from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  parseTarget,
  type Invalid,
  type Outcome,
  type ReadResult,
  type WriteResult,
} from "./results";
import {
  asTask,
  detach,
  keepDonePast,
  keepSkipped,
  occurrenceTask,
  separateTies,
  seriesOf,
  listDates,
  type ListDates,
  takeOut,
  targetOf,
  userToday,
  type Occurrence,
} from "./series-tasks";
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

async function reopen(change: Change, id: string) {
  await change.update("reopen", "task", [id], { status: "open", completedAt: null });
}

// A completed task has no open subtasks, so an open one reopens its parent.
async function reopenParent(change: Change, id: string) {
  const task = (await loadItem(change.read, "task", id))!;
  if (!task.parentId || task.status !== "open") return;
  await reopen(change, task.parentId);
}

/** Why the task cannot take whole days up to `lastDate`. */
function refusedLastDate(task: {
  dueDate: string | null;
  dueTime?: string | null;
  lastDate?: string | null;
}): Invalid | null {
  if (!task.lastDate) return null;
  const fields = ["lastDate"];
  if (!task.dueDate) return invalid("last_date_without_date", { fields });
  if (task.dueTime) return invalid("last_date_with_time", { fields });
  return task.lastDate < task.dueDate ? invalid("last_date_before_date", { fields }) : null;
}

/**
 * Whether only `UNTIL` changes or the end is removed, and the first open date
 * stays one. Another `COUNT` counts from that date, as a new rule does.
 */
function onlyEndDiffers(task: Task, after: string | null | undefined) {
  const { recurrenceRule: before, recurrenceStart: start, dueDate } = task;
  if (!before || !after || !start || !dueDate) return false;
  const [a, b] = [parseRule(before), parseRule(after)];
  if (!("rule" in a) || !("rule" in b) || b.rule.count !== null) return false;
  const open = { until: null, count: null };
  if (formatRule({ ...a.rule, ...open }) !== formatRule({ ...b.rule, ...open })) return false;
  return occurrencesBetween(after, start, dueDate, dueDate).length > 0;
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
  /** The task that the date of the series is now. */
  occurrence?: Occurrence;
  /** The series has no further date and is completed. */
  seriesEnded?: true;
  /** The completed task has a rule that cannot be calculated. */
  ruleUnsupported?: true;
  /** The date to move to the trash was left out of the series already. */
  leftOut?: true;
};

const withOccurrence = (
  result: WriteResult<Task>,
  found: Pick<CompletionResult, "occurrence" | "seriesEnded" | "ruleUnsupported" | "leftOut">,
): CompletionResult => (result.status === "ok" ? { ...result, ...found } : result);

/** The checks and writes of `createTask` within a change that other writes can be part of. */
export async function insertTask(change: Change, data: z.output<typeof createTaskSchema>) {
  const { id: givenId, tagIds, tagNames, subtasks, parentId, ...values } = data;
  if (values.dueTime && !values.dueDate) return invalid("due_time_without_date");
  const refused = refusedLastDate(values);
  if (refused) return refused;
  const repeats = recurrence(values, { dueDate: values.dueDate, parentId });
  if ("status" in repeats) return repeats;

  if (givenId) {
    const again = await repeated(change.read, "task", givenId);
    if (again) return again;
  }
  const givenSubIds = subtasks.flatMap((subtask) => subtask.id ?? []);
  if (await idOfAnotherKind(change.read, "task", givenSubIds)) {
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
  await reopenParent(change, id);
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
  return runChange(by, db, (change) => insertTask(change, data));
}

type Found = Pick<CompletionResult, "occurrence" | "seriesEnded" | "ruleUnsupported" | "leftOut">;

/**
 * One action on a task, outside the trash unless `withTrashed`. The action says
 * itself what is done already and needs no version check.
 */
function taskAction(
  by: Author,
  id: string,
  db: Database,
  run: (change: Change, task: Task) => Promise<Outcome<unknown> | void>,
  { withTrashed = false } = {},
): Promise<WriteResult<Task>> {
  return runChange<Task>(by, db, async (change) => {
    const task = await loadItem(change.read, "task", id);
    if (!task || (!withTrashed && task.deletedAt)) return notFound;
    const outcome = await run(change, task);
    if (outcome && outcome.status !== "ok") return outcome as Outcome<Task>;
    return ok((await loadItem(change.read, "task", id))!);
  });
}

const stale = (task: Task, expectedVersion: number | undefined) =>
  expectedVersion !== undefined && task.version !== expectedVersion
    ? ({ status: "conflict", current: task } as const)
    : undefined;

const noSuchDate = () => invalid("not_an_occurrence", { fields: ["occurrenceDate"] });
const notRecurring = () => invalid("not_recurring", { fields: ["occurrenceDate"] });

type Changes = Omit<z.output<typeof updateTaskSchema>, "expectedVersion" | "occurrenceDate">;

/** Whether the input would change nothing, as the same request again. */
async function alreadySo(read: Reader, task: Task, data: Changes) {
  const { tagIds, tagNames, restartSeries, ...values } = data;
  if (restartSeries) return false;
  const differs = Object.entries(values).some(
    ([name, value]) => value !== undefined && value !== task[name as keyof Task],
  );
  if (differs) return false;
  if (!tagIds && !tagNames) return true;
  const wanted = new Set(tagIds ?? []);
  for (const name of tagNames ?? []) {
    const found = await tagNamed(read, name);
    if (!found) return false;
    wanted.add(found);
  }
  return [...wanted].sort().join() === task.tagIds.join();
}

export async function updateTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(updateTaskSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, occurrenceDate, ...rest } = data;

  if (!occurrenceDate) {
    const target = { entity: "task" as const, id: itemId, expectedVersion };
    return changeItem(by, db, target, (change, task) => writeUpdate(change, task, rest));
  }
  const found: Found = {};
  const result = await taskAction(by, itemId, db, (change, task) =>
    updateDate(by, change, task, occurrenceDate, rest, expectedVersion, found),
  );
  return withOccurrence(result, found);
}

/** Changes one date of a series, which becomes a task of its own with that. */
export async function updateDate(
  by: Author,
  change: Change,
  series: Task,
  date: PlainDate,
  data: Changes,
  expectedVersion: number | undefined,
  found: Found = {},
): Promise<Outcome<unknown> | void> {
  if (!seriesOf(series)) return notRecurring();
  if (data.recurrenceRule !== undefined || data.restartSeries) {
    return invalid("invalid_input", { fields: ["recurrenceRule"] });
  }
  const target = await targetOf(change.read, series, date);
  if (target.is === "gone") return notFound;
  if (target.is === "no_date") return noSuchDate();
  const own = target.is === "task" ? target.task : undefined;
  if (own) found.occurrence = { id: own.id, date };
  if (await alreadySo(change.read, own ?? asTask(series, date), data)) return;
  const conflict = stale(series, expectedVersion);
  if (conflict) return conflict;
  const task = own ?? (await detach(by, change, series, date, { action: "update" })).task;
  found.occurrence = { id: task.id, date };
  return writeUpdate(change, task, data);
}

/** The checks and writes of `updateTask` within a change that other writes can be part of. */
export async function writeUpdate(
  change: Change,
  task: Task,
  data: Changes,
): Promise<Invalid | void> {
  const { projectId, tagIds, tagNames, restartSeries, ...values } = data;
  const moves = projectId !== undefined && projectId !== task.projectId;
  if (moves && task.parentId) return invalid("project_differs_from_parent");
  if (moves && projectId && !(await liveProject(change.read, projectId))) {
    return invalid("project_not_found");
  }
  const dueDate = values.dueDate === undefined ? task.dueDate : values.dueDate;
  let dueTime = values.dueTime;
  // Whole days replace a time, and a time the whole days.
  if (dueTime === undefined) dueTime = dueDate && !values.lastDate ? task.dueTime : null;
  if (dueTime && !dueDate) return invalid("due_time_without_date");
  let lastDate = values.lastDate;
  if (lastDate === undefined) {
    // A new first day keeps the number of days.
    lastDate =
      task.lastDate && dueDate && !dueTime
        ? (addDays(task.lastDate, daysBetween(task.dueDate!, dueDate)) ?? lastDay)
        : null;
  }
  const refused = refusedLastDate({ dueDate, dueTime, lastDate });
  if (refused) return refused;
  let allTags: string[] | undefined;
  if (tagIds || tagNames) {
    const found = await change.resolveTags(tagIds ?? [], tagNames ?? []);
    if (!found) return invalid("tag_not_found");
    if (found.length > maxTagsPerTask) return invalid("invalid_input", { fields: ["tagNames"] });
    allTags = found;
  }
  // A series on another day counts from there.
  const restart = restartSeries || (!!task.recurrenceRule && dueDate !== task.dueDate);
  const repeats = recurrence(values, { dueDate, parentId: task.parentId }, task, restart);
  if ("status" in repeats) return repeats;
  // Only another end leaves all dates where they are, also the left out ones.
  const endOnly = !restart && onlyEndDiffers(task, repeats.values.recurrenceRule);
  if (endOnly) delete repeats.values.recurrenceStart;

  // What the series left out and still is one of its dates stays left out.
  const ofSeries: { skippedDates?: string[]; doneBefore?: null } = {};
  const { recurrenceRule: rule } = repeats.values;
  const start = endOnly ? task.recurrenceStart : repeats.values.recurrenceStart;
  // A new rule or start begins there. What counts as done before it stays.
  if (!endOnly && rule !== undefined) {
    const from = rule === null ? task.dueDate : start!;
    await keepDonePast(change, task, from!);
    if (task.doneBefore) ofSeries.doneBefore = null;
  }
  if (rule === null) {
    ofSeries.skippedDates = [];
    ofSeries.doneBefore = null;
  } else if (rule && dueDate && !endOnly) {
    const series = { rule, start: start!, dueDate, skippedDates: [], doneBefore: null };
    // Also the dates that are tasks of their own, so that none is there twice,
    // whoever asks.
    const own = await change.read
      .select({ date: tasks.occurrenceDate })
      .from(tasks)
      .where(and(eq(tasks.seriesId, task.id), notTrashed(tasks)));
    // A date that was only left out is one again if the series is put on it.
    const leftOut = task.skippedDates.filter((date) => date !== dueDate);
    const out = new Set([...leftOut, ...own.map(({ date }) => date!)]);
    ofSeries.skippedDates = [...out]
      .filter((date) => isCalculable(rule) && isDateOfSeries(series, date))
      .sort();
  }
  await change.update("update", "task", [task.id], {
    ...values,
    ...repeats.values,
    ...ofSeries,
    dueTime,
    lastDate,
  });
  // It starts on the first date that is not left out.
  if (dueDate && ofSeries.skippedDates?.includes(dueDate)) {
    await takeOut(change, (await loadItem(change.read, "task", task.id))!, dueDate);
  }
  if (moves) await move(change, task, { projectId });
  if (allTags) await change.setTaskTags("update", task.id, allTags);
}

async function completeWithSubtasks(change: Change, task: Task) {
  const open = await ids(
    change.read,
    and(eq(tasks.parentId, task.id), eq(tasks.status, "open"), notTrashed(tasks)),
  );
  await change.update("complete", "task", [task.id, ...open], {
    status: "completed",
    completedAt: change.now,
  });
}

/**
 * Also completes the open subtasks. Of a series it completes one date, which
 * becomes a task of its own: `occurrenceDate`, else the one that lists show.
 * `wholeSeries` completes the series itself. Completing what is completed writes
 * nothing.
 */
export async function completeTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(completionSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, occurrenceDate, wholeSeries } = data;

  const found: Found = {};
  const result = await taskAction(by, itemId, db, async (change, task) => {
    const series = seriesOf(task);
    if (!series && occurrenceDate && occurrenceDate !== task.dueDate) return notRecurring();
    // A rule that cannot be calculated has no dates to take one from.
    const unsupported = series && !isCalculable(series.rule);
    if (!series || wholeSeries || unsupported) {
      if (unsupported) found.ruleUnsupported = true;
      if (task.status === "completed") return;
      const conflict = stale(task, expectedVersion);
      if (conflict) return conflict;
      return completeWithSubtasks(change, task);
    }
    if (!occurrenceDate && task.status === "completed") return;
    const date =
      occurrenceDate ?? shownDateOfSeries(series, await userToday(by, change.read));
    const target = await targetOf(change.read, task, date);
    if (target.is === "gone") return notFound;
    if (target.is === "no_date") return noSuchDate();
    if (target.is === "date" && target.done) return;
    if (target.is === "task") {
      found.occurrence = { id: target.task.id, date };
      if (target.task.status === "completed") return;
    }
    const conflict = stale(task, expectedVersion);
    if (conflict) return conflict;
    if (target.is === "task") return completeWithSubtasks(change, target.task);
    const made = await detach(by, change, task, date, { action: "complete" });
    found.occurrence = { id: made.task.id, date };
    if (made.ended) found.seriesEnded = true;
  });
  return withOccurrence(result, found);
}

/**
 * Reopening a subtask also reopens its parent, but not the other way round. A
 * reopened date of a series is a task of its own, and the series is as before.
 */
export async function reopenTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(completionSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, occurrenceDate, wholeSeries } = data;

  const found: Found = {};
  const result = await taskAction(by, itemId, db, async (change, task) => {
    const series = seriesOf(task);
    let target = task;
    if (occurrenceDate && series && !wholeSeries) {
      const date = await targetOf(change.read, task, occurrenceDate);
      if (date.is === "gone") return notFound;
      if (date.is === "no_date") return noSuchDate();
      if (date.is === "date") {
        if (!date.done) return;
        const conflict = stale(task, expectedVersion);
        if (conflict) return conflict;
        const how = { action: "update" as const, open: true };
        const made = await detach(by, change, task, occurrenceDate, how);
        found.occurrence = { id: made.task.id, date: occurrenceDate };
        return;
      }
      target = date.task;
      found.occurrence = { id: target.id, date: occurrenceDate };
    } else if (occurrenceDate && !series && occurrenceDate !== task.dueDate) {
      return notRecurring();
    }
    if (target.status === "open") return;
    // The version is that of the item that the caller named.
    const conflict = stale(task, expectedVersion);
    if (conflict) return conflict;
    // An open series needs an open date, also after those that count as done.
    const own = seriesOf(target);
    let open: PlainDate | null = null;
    if (own && isCalculable(own.rule)) {
      const done = own.doneBefore && runningFrom(own, own.doneBefore);
      const from = done && done > own.dueDate ? done : own.dueDate;
      open = nextDate({ ...own, completed: false }, from);
      if (!open) return invalid("series_ended");
    }
    await reopen(change, target.id);
    if (open && open !== own!.dueDate) {
      await change.update("update", "task", [target.id], {
        dueDate: open,
        lastDate: own!.spanDays ? (addDays(open, own!.spanDays) ?? lastDay) : null,
      });
    }
    await reopenParent(change, target.id);
  });
  return withOccurrence(result, found);
}

/** Takes one date out of its series, without a task of its own. */
export async function skipOccurrence(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(skipOccurrenceSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, occurrenceDate } = data;

  const found: Found = {};
  const result = await taskAction(by, itemId, db, async (change, task) => {
    if (!seriesOf(task)) return notRecurring();
    const target = await targetOf(change.read, task, occurrenceDate);
    if (target.is === "no_date") return noSuchDate();
    // Left out, or a task of its own: no part of the series either way.
    if (target.is !== "date") return;
    const conflict = stale(task, expectedVersion);
    if (conflict) return conflict;
    if ((await takeOut(change, task, occurrenceDate)).ended) found.seriesEnded = true;
  });
  return withOccurrence(result, found);
}

type Placement = { parentId?: string | null; projectId?: string | null; after?: string | null };

/** The one way to change the order, the project or the parent of a task. */
async function move(
  change: Change,
  task: Task,
  data: Placement,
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
  await reopenParent(change, task.id);
}

/** Changes the order, the project or the parent. See `moveTaskSchema`. */
export async function moveTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(moveTaskSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, ...placement } = data;

  const target = { entity: "task" as const, id: itemId, expectedVersion };

  return changeItem(by, db, target, (change, task) => move(change, task, placement));
}

/** Takes the task and its subtasks into the trash. */
async function intoTrash(change: Change, task: Task) {
  const subtasks = await ids(change.read, and(eq(tasks.parentId, task.id), notTrashed(tasks)));
  await change.update("trash", "task", [task.id], { deletedAt: change.now });
  await change.update("trash", "task", subtasks, {
    deletedAt: change.now,
    trashedWith: task.id,
  });
}

/**
 * Also takes the subtasks into the trash. Of a series, the dates that are tasks
 * of their own stay. With `occurrenceDate` only that date goes there, as a task.
 */
export async function trashTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(occurrenceSchema, id, input);
  if (failure) return failure;
  const { expectedVersion, occurrenceDate } = data;

  if (!occurrenceDate) {
    const target = {
      entity: "task" as const,
      id: itemId,
      expectedVersion,
      withTrashed: true,
      done: (task: Task) => !!task.deletedAt,
    };
    return changeItem(by, db, target, (change, task) => intoTrash(change, task));
  }
  const found: Found = {};
  const result = await taskAction(by, itemId, db, async (change, task) => {
    if (!seriesOf(task)) return notRecurring();
    const target = await targetOf(change.read, task, occurrenceDate);
    if (target.is === "no_date") return noSuchDate();
    // Called again, or the date is no part of the series any more.
    if (target.is === "gone") {
      const own = await occurrenceTask(change.read, task.id, occurrenceDate);
      if (own) found.occurrence = { id: own.id, date: occurrenceDate };
      else found.leftOut = true;
      return;
    }
    const conflict = stale(task, expectedVersion);
    if (conflict) return conflict;
    if (target.is === "task") {
      found.occurrence = { id: target.task.id, date: occurrenceDate };
      return intoTrash(change, target.task);
    }
    const made = await detach(by, change, task, occurrenceDate, { action: "trash" });
    found.occurrence = { id: made.task.id, date: occurrenceDate };
    if (made.ended) found.seriesEnded = true;
  });
  return withOccurrence(result, found);
}

/**
 * Restores a task and what went into the trash with it. Without its
 * project it goes into the Inbox, without its parent it becomes a normal task.
 */
export async function restoreTask(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<CompletionResult> {
  const { itemId, data, failure } = parseTarget(versionSchema, id, input);
  if (failure) return failure;
  const target = {
    entity: "task" as const,
    id: itemId,
    ...data,
    withTrashed: true,
    done: (task: Task) => !task.deletedAt,
  };

  return changeItem(by, db, target, async (change, task) => {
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

    // Taken along by this task, or by the same project as this task. Dates of a
    // series can have gone with it.
    const together = await ids(
      read,
      and(
        or(
          eq(tasks.parentId, task.id),
          and(eq(tasks.seriesId, task.id), eq(tasks.trashedWith, task.id)),
        ),
        or(
          eq(tasks.trashedWith, task.id),
          task.trashedWith ? eq(tasks.trashedWith, task.trashedWith) : undefined,
        ),
      ),
    );
    const below = together.length
      ? await ids(read, and(isAnyOf(tasks.parentId, together), isAnyOf(tasks.trashedWith, together)))
      : [];
    await change.update("restore", "task", [...together, ...below], {
      deletedAt: null,
      trashedWith: null,
    });
    await change.update("move", "task", await ids(read, eq(tasks.parentId, task.id)), {
      projectId,
    });
    await reopenParent(change, task.id);
    await keepSkipped(change, task);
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

/** A task of a list. A series is there once, with the date that `shownDate` says. */
export type ListedTask = Task & ListDates;

// A completed one keeps its own date, as the lists of completed tasks have it.
const withShownDates = (found: Task[], day: PlainDate): ListedTask[] =>
  found.map((task) =>
    task.status === "completed" ? task : { ...task, ...listDates(task, day) },
  );

/**
 * With the dates that the lists show of a series. For every task that goes to the
 * browser, so that it never has another date there.
 */
export async function asListed(
  by: Author,
  task: Task,
  db: Database = getDb(),
): Promise<ReadResult<ListedTask>> {
  return withoutQueryDetails(async () =>
    ok(withShownDates([task], await userToday(by, db))[0]!),
  );
}

/** The top level of a project or of the Inbox, or the subtasks of a task, in order. */
export async function listTasks(
  by: Author,
  filter: unknown,
  db: Database = getDb(),
): Promise<ReadResult<ListedTask[]>> {
  const { data, failure } = parse(listTasksSchema, filter);
  if (failure) return failure;
  return withoutQueryDetails(async () => {
    const where = "parentId" in data ? list(data.parentId, null) : list(null, data.projectId);
    const order = [asc(tasks.position), asc(tasks.id)];
    const found = await selectTasks(db, and(where, notTrashed(tasks)), ...order);
    return ok(withShownDates(found, await userToday(by, db)));
  });
}

export type TasksByStatus = {
  /** In their stored order. */
  open: ListedTask[];
  /** The most recently completed ones, newest first. */
  completed: Task[];
  /** All completed tasks, also those that the limit leaves out. */
  completedTotal: number;
  /** The subtasks of all tasks above, in their stored order. */
  subtasks: Task[];
};

/** The top level of a project or of the Inbox, open and completed apart. */
export async function listTasksByStatus(
  by: Author,
  filter: unknown,
  db: Database = getDb(),
): Promise<ReadResult<TasksByStatus>> {
  const { data, failure } = parse(listTasksByStatusSchema, filter);
  if (failure) return failure;
  const inList = and(list(null, data.projectId), notTrashed(tasks));

  const order = [asc(tasks.position), asc(tasks.id)];
  const result = await readTopLevel(by, db, inList, order, data.completedLimit);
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
  by: Author,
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

  return readTopLevel(by, db, listed, order, data.completedLimit, data.openLimit);
}

const todaySchema = z.strictObject({ now: z.date().optional() });

/**
 * The top level of what matters today in the zone of the user, without the trash
 * and archived projects. Open: the task or one of its subtasks is overdue or due
 * today, or a subtask was completed today. Completed: those completed today. `more` says that there are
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
  const next = instantOf(addDays(day, 1) ?? lastDay, "00:00", zone);
  const completedToday = (table: typeof tasks) =>
    and(gte(table.completedAt, first), lt(table.completedAt, next));
  // The task itself or one of its subtasks.
  const item = alias(tasks, "item") as unknown as typeof tasks;
  const relevant = db
    .select({ id: item.id })
    .from(item)
    .where(
      and(
        or(eq(item.id, tasks.id), eq(item.parentId, tasks.id)),
        notTrashed(item),
        or(
          and(eq(item.status, "open"), lte(item.dueDate, day)),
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
  return readTopLevel(by, db, listed, order, 200, 500);
}

/** One snapshot, so that no task is missing or listed twice. */
function readTopLevel(
  by: Author,
  db: Database,
  listed: SQL | undefined,
  order: SQL[],
  completedLimit: number,
  openLimit?: number,
): Promise<ReadResult<TasksByStatus & { more: boolean }>> {
  const open = and(listed, eq(tasks.status, "open"));
  const completed = and(listed, eq(tasks.status, "completed"), notEndedSeries);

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
        const day = await userToday(by, tx);
        return ok({
          open: withShownDates(openTasks, day) as ListedTask[],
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

/** As `getTask`, with the dates that a list shows of a series. */
export async function getListedTask(
  by: Author,
  id: string,
  db: Database = getDb(),
): Promise<ReadResult<ListedTask>> {
  const found = await getTask(by, id, db);
  return found.status === "ok" ? asListed(by, found.value, db) : found;
}

/** The open tasks of the Inbox, as its list shows them. */
export async function countInbox(_by: Author, db: Database = getDb()): Promise<ReadResult<number>> {
  return withoutQueryDetails(async () => {
    const where = and(list(null, null), eq(tasks.status, "open"), notTrashed(tasks));
    const [row] = await db.select({ value: count() }).from(tasks).where(where);
    return ok(row!.value);
  });
}

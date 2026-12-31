// Time blocks: time that is planned for a task. The blocks of a task in the trash
// are neither listed nor found, and come back with it.
import { and, asc, count, desc, eq, gt, gte, isNull, lt, notExists, sql } from "drizzle-orm";
import { z } from "zod";

import {
  createBlockSchema,
  listBlocksSchema,
  postponeTaskSchema,
  updateBlockSchema,
} from "../../lib/block-input";
import { maxBlockMinutes } from "../../lib/block-length";
import { instantOf } from "../../lib/due-date";
import { timedInstants } from "../../lib/event-time";
import type { PlainDate } from "../../lib/format";
import { blocksToMove } from "../../lib/postpone";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { createTaskSchema, itemIdSchema, versionSchema } from "../../lib/task-input";
import type { TaskPriority } from "../../lib/task-values";
import { defaultTimeZone, localTimeAt, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { auditLog, projects, tasks, timeBlocks } from "../db/schema";

import { runChange, type Author, type Change } from "./change";
import { withoutQueryDetails } from "./query-error";
import { idOfAnotherKind, isAnyOf, loadItem, notTrashed, type Items, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type Invalid,
  type Outcome,
  type ReadResult,
  type WriteResult,
} from "./results";
import { insertTask, writeUpdate } from "./tasks";
import { readTimeZone } from "./user-settings";

export type TimeBlock = Items["time_block"];

/** A block with what a calendar shows of its task. */
export type ListedBlock = TimeBlock & {
  title: string;
  completed: boolean;
  priority: TaskPriority;
  /** To complete or reopen the task from the block. */
  taskVersion: number;
  /** Set for a subtask. */
  parentId: string | null;
  recurrenceRule: string | null;
  /** Null in the Inbox, as are its name and colour. */
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
};

export type UnplannedTask = {
  id: string;
  title: string;
  priority: TaskPriority;
  version: number;
  dueDate: PlainDate | null;
  /** `HH:MM:SS` */
  dueTime: string | null;
  estimateMinutes: number | null;
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
};

export type PlannedTime = {
  blockId: string;
  startsAt: Date;
  endsAt: Date;
  version: number;
  /** Other blocks of the task that have not ended yet. */
  more: number;
};

/** A range with more blocks is refused, as for events. */
export const maxListedBlocks = 10_000;
/** `listUnplanned` gives this many tasks and counts the rest. */
export const maxUnplanned = 200;
/** As many tasks as `plannedTimes` takes at once. */
export const maxPlannedTasks = 10_000;

type Times = { startsAt: Date; endsAt: Date };

/**
 * The times of a block after the input, from those that it has. A new start
 * alone keeps the length. Null if the input says nothing about them.
 */
async function timesOf(
  by: Author,
  read: Reader,
  input: { start?: string; end?: string; minutes?: number; timeZone?: string },
  present: Times | null,
): Promise<{ times: Times | null; failure?: never } | { failure: Invalid }> {
  const { start, end, minutes } = input;
  if (start === undefined && end === undefined && minutes === undefined) return { times: null };
  const timeZone = input.timeZone ?? (await readTimeZone(by, read));
  // The given start as an instant, or the present one.
  const startsAt =
    start === undefined
      ? present!.startsAt
      : timedInstants(
          { start, end: start },
          present && { startsAt: present.startsAt, endsAt: present.startsAt },
          timeZone,
        )!.startsAt;
  let times: Times;
  if (end !== undefined) {
    const found = timedInstants({ start, end }, present && { ...present, startsAt }, timeZone);
    if (!found) return { failure: invalid("end_before_start", { fields: ["end"] }) };
    times = found;
  } else {
    const length =
      minutes === undefined
        ? present!.endsAt.getTime() - present!.startsAt.getTime()
        : minutes * 60_000;
    times = { startsAt, endsAt: new Date(startsAt.getTime() + length) };
  }
  const length = times.endsAt.getTime() - times.startsAt.getTime();
  const field = end === undefined ? "minutes" : "end";
  if (length <= 0) return { failure: invalid("end_before_start", { fields: [field] }) };
  if (length > maxBlockMinutes * 60_000) {
    return { failure: invalid("block_too_long", { fields: [field] }) };
  }
  return { times };
}

/** The block, unless it or its task is gone or the task is in the trash. */
async function liveBlock(read: Reader, id: string) {
  const block = await loadItem(read, "time_block", id);
  if (!block) return null;
  const task = await loadItem(read, "task", block.taskId);
  return task && !task.deletedAt ? block : null;
}

/** The checks and writes of `createBlock` within a change. */
async function insertBlock(
  by: Author,
  change: Change,
  data: z.output<typeof createBlockSchema>,
): Promise<Outcome<TimeBlock>> {
  const { id: givenId, taskId } = data;
  // The same request again, as for tasks. See `createTask`.
  if (givenId) {
    const existing = await loadItem(change.read, "time_block", givenId);
    if (existing) {
      const block = await liveBlock(change.read, givenId);
      return block ? ok(block) : notFound;
    }
    // It was removed: a late repetition must not bring it back.
    const [removed] = await change.read
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.entityType, "time_block"), eq(auditLog.entityId, givenId)))
      .limit(1);
    if (removed) return notFound;
    if (await idOfAnotherKind(change.read, "time_block", [givenId])) {
      return invalid("invalid_input", { fields: ["id"] });
    }
  }
  const task = await loadItem(change.read, "task", taskId);
  if (!task || task.deletedAt) return invalid("task_not_found", { fields: ["taskId"] });
  if (task.status !== "open") return invalid("task_completed", { fields: ["taskId"] });
  const found = await timesOf(by, change.read, data, null);
  if (found.failure) return found.failure;
  const id = await change.insert("time_block", {
    ...(givenId && { id: givenId }),
    taskId,
    ...found.times!,
  });
  return ok((await loadItem(change.read, "time_block", id))!);
}

/** Plans time for an open task. */
export async function createBlock(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<TimeBlock>> {
  const { data, failure } = parse(createBlockSchema, input);
  if (failure) return failure;
  return runChange<TimeBlock>(by, db, (change) => insertBlock(by, change, data));
}

/** A task at the top level with the ID that the caller chose. */
const newTaskSchema = createTaskSchema
  .omit({ parentId: true, subtasks: true })
  .required({ id: true });

/**
 * Creates a task and its first block in one change, both or neither, and returns
 * the block. Both IDs come from the caller: the same request again creates
 * nothing, and brings back nothing that was removed since.
 */
export async function createTaskWithBlock(
  by: Author,
  input: { task: unknown; block: object },
  db: Database = getDb(),
): Promise<WriteResult<TimeBlock>> {
  const task = parse(newTaskSchema, input.task);
  if (task.failure) return task.failure;
  const taskId = task.data.id;
  const block = parse(createBlockSchema, { ...input.block, taskId });
  if (block.failure) return block.failure;
  const blockId = block.data.id;
  if (!blockId) return invalid("invalid_input", { fields: ["id"] });

  return runChange<TimeBlock>(by, db, async (change) => {
    const existed = await loadItem(change.read, "task", taskId);
    const made = await insertTask(change, { ...task.data, parentId: null, subtasks: [] });
    if (made.status !== "ok") return made;
    // The same request again. A block that is gone stays gone.
    if (existed) {
      const found = await liveBlock(change.read, blockId);
      return found?.taskId === taskId ? ok(found) : notFound;
    }
    const planned = await insertBlock(by, change, block.data);
    // The ID of a block of another task.
    if (planned.status === "ok" && planned.value.taskId !== taskId) {
      return invalid("invalid_input", { fields: ["id"] });
    }
    return planned;
  });
}

/** One action on a block that is found, at the version that the caller expects. */
function blockAction(
  by: Author,
  id: string,
  expectedVersion: number | undefined,
  db: Database,
  run: (change: Change, block: TimeBlock) => Promise<Outcome<TimeBlock>>,
): Promise<WriteResult<TimeBlock>> {
  return runChange<TimeBlock>(by, db, async (change) => {
    const block = await liveBlock(change.read, id);
    if (!block) return notFound;
    if (expectedVersion !== undefined && block.version !== expectedVersion) {
      return { status: "conflict", current: block };
    }
    return run(change, block);
  });
}

/** Moves a block or changes its length, also that of a completed task. */
export async function updateBlock(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<TimeBlock>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(updateBlockSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  return blockAction(by, item.data, data.expectedVersion, db, async (change, block) => {
    const found = await timesOf(by, change.read, data, block);
    if (found.failure) return found.failure;
    if (found.times) await change.update("update", "time_block", [block.id], found.times);
    return ok((await loadItem(change.read, "time_block", block.id))!);
  });
}

/** Removes a block, and returns it as it was. Undoing brings it back. */
export async function removeBlock(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<TimeBlock>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  return blockAction(by, item.data, data.expectedVersion, db, async (change, block) => {
    await change.remove("time_block", block.id);
    return ok(block);
  });
}

/**
 * Moves an open task to the date `to`, tomorrow, in one change: the due date of
 * a task that is due before it, and the blocks of the day before, see
 * `blocksToMove`, to the same wall time. `blocks` are those of that day as the
 * caller saw them. A repeated request changes nothing.
 */
export async function postponeTask(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
  now = new Date(),
): Promise<WriteResult<Items["task"]>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(postponeTaskSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { to, expectedVersion, blocks: seen } = data;
  const day = addDays(to, -1);
  if (!day) return invalid("invalid_input", { fields: ["to"] });

  return runChange<Items["task"]>(by, db, async (change) => {
    const task = await loadItem(change.read, "task", item.data);
    if (!task || task.deletedAt) return notFound;
    if (task.status !== "open") return invalid("task_completed", { fields: ["id"] });
    const zone = parseTimeZone(await readTimeZone(by, change.read)) ?? defaultTimeZone;
    const first = instantOf(day, "00:00", zone);
    const next = instantOf(to, "00:00", zone);
    const own = await change.read
      .select()
      .from(timeBlocks)
      .where(eq(timeBlocks.taskId, task.id))
      .orderBy(asc(timeBlocks.startsAt), asc(timeBlocks.id));
    const due = task.dueDate !== null && task.dueDate < to;
    // Done already, as for the same request again. A block that began before the
    // day is now on that day and reaches beyond it.
    const moved = seen.some((block) =>
      own.some(
        ({ id, version, startsAt, endsAt }) =>
          id === block.id &&
          (startsAt >= next || (version > block.version && startsAt >= first && endsAt > next)),
      ),
    );
    const changed = task.dueDate === to && task.version !== expectedVersion;
    if (!due && (seen.length === 0 || moved || changed)) return ok(task);

    const conflict = { status: "conflict" as const, current: task };
    if (task.version !== expectedVersion) return conflict;
    const today = own.filter(({ startsAt, endsAt }) => startsAt < next && endsAt > first);
    const unchanged =
      today.length === seen.length &&
      today.every(({ id, version }) =>
        seen.some((block) => block.id === id && block.version === version),
      );
    if (!unchanged) return conflict;

    if (due) {
      const refused = await writeUpdate(change, task, { dueDate: to });
      if (refused) return refused;
    }
    for (const block of blocksToMove(today, { now, due })) {
      // By one day from where it starts, which can be before the day.
      const local = localTimeAt(block.startsAt, zone);
      const date = addDays(local.slice(0, 10), 1);
      if (!date) return invalid("invalid_input", { fields: ["to"] });
      const start = `${date}T${local.slice(11)}`;
      const found = await timesOf(by, change.read, { start, timeZone: zone }, block);
      if (found.failure) return found.failure;
      await change.update("update", "time_block", [block.id], found.times!);
    }
    return ok((await loadItem(change.read, "task", task.id))!);
  });
}

// Both are empty for the Inbox.
const activeProject = and(isNull(projects.archivedAt), isNull(projects.deletedAt));

/**
 * The blocks that touch the days from `from` to `to`, by start. As
 * `listDueTasks`, it leaves out the trash and archived projects.
 */
export async function listBlocks(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<ListedBlock[]>> {
  const { data, failure } = parse(listBlocksSchema, input);
  if (failure) return failure;

  return withoutQueryDetails(async () => {
    const zone = data.timeZone ?? (await readTimeZone(by, db));
    const startOf = (date: string) => instantOf(date, "00:00", zone);
    const first = startOf(data.from);
    const next = startOf(addDays(data.to, 1) ?? lastDate);
    const rows = await db
      .select({
        id: timeBlocks.id,
        taskId: timeBlocks.taskId,
        startsAt: timeBlocks.startsAt,
        endsAt: timeBlocks.endsAt,
        version: timeBlocks.version,
        createdAt: timeBlocks.createdAt,
        updatedAt: timeBlocks.updatedAt,
        title: tasks.title,
        completed: sql<boolean>`${tasks.status} = 'completed'`,
        priority: tasks.priority,
        taskVersion: tasks.version,
        parentId: tasks.parentId,
        recurrenceRule: tasks.recurrenceRule,
        projectId: tasks.projectId,
        projectName: projects.name,
        projectColor: projects.color,
      })
      .from(timeBlocks)
      .innerJoin(tasks, eq(tasks.id, timeBlocks.taskId))
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          lt(timeBlocks.startsAt, next),
          gt(timeBlocks.endsAt, first),
          // Implied, and lets the database use the index.
          gte(timeBlocks.endsAt, first),
          notTrashed(tasks),
          activeProject,
        ),
      )
      .orderBy(asc(timeBlocks.startsAt), asc(timeBlocks.id))
      .limit(maxListedBlocks + 1);
    return rows.length > maxListedBlocks ? invalid("too_many_entries") : ok(rows);
  });
}

const atSchema = z.strictObject({ now: z.date().optional() });

/**
 * The open tasks without a parent that have no block which ends after `now`, the
 * next due first, then by priority and place. A block of a subtask does not count
 * for its parent. Archived projects are left out.
 */
export async function listUnplanned(
  _by: Author,
  input: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<{ tasks: UnplannedTask[]; total: number }>> {
  const { data, failure } = parse(atSchema, input);
  if (failure) return failure;
  const now = data.now ?? new Date();

  return withoutQueryDetails(async () => {
    const planned = db
      .select({ id: timeBlocks.id })
      .from(timeBlocks)
      .where(and(eq(timeBlocks.taskId, tasks.id), gt(timeBlocks.endsAt, now)));
    const rows = await db
      .select({
        id: tasks.id,
        title: tasks.title,
        priority: tasks.priority,
        version: tasks.version,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        estimateMinutes: tasks.estimateMinutes,
        projectId: tasks.projectId,
        projectName: projects.name,
        projectColor: projects.color,
        // Counted before the limit, in the same query.
        total: sql<number>`(${count()} over ())::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          isNull(tasks.parentId),
          eq(tasks.status, "open"),
          notTrashed(tasks),
          activeProject,
          notExists(planned),
        ),
      )
      .orderBy(
        asc(tasks.dueDate),
        sql`${tasks.dueTime} asc nulls first`,
        desc(tasks.priority),
        asc(tasks.position),
        asc(tasks.id),
      )
      .limit(maxUnplanned);
    return ok({
      tasks: rows.map(({ id, title, priority, version, dueDate, dueTime, ...rest }) => ({
        id,
        title,
        priority,
        version,
        dueDate,
        dueTime,
        estimateMinutes: rest.estimateMinutes,
        projectId: rest.projectId,
        projectName: rest.projectName,
        projectColor: rest.projectColor,
      })),
      total: rows[0]?.total ?? 0,
    });
  });
}

const plannedSchema = z.strictObject({
  taskIds: z.array(itemIdSchema).max(maxPlannedTasks),
  now: z.date().optional(),
});

/**
 * The planned time of each of these tasks that has one: the next block that ends
 * after `now`, else the last one before. Tasks in the trash have none.
 */
export async function plannedTimes(
  _by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<Record<string, PlannedTime>>> {
  const { data, failure } = parse(plannedSchema, input);
  if (failure) return failure;
  const now = data.now ?? new Date();

  return withoutQueryDetails(async () => {
    const ahead = sql`${timeBlocks.endsAt} > ${now.toISOString()}::timestamptz`;
    const rows = await db
      .selectDistinctOn([timeBlocks.taskId], {
        taskId: timeBlocks.taskId,
        blockId: timeBlocks.id,
        startsAt: timeBlocks.startsAt,
        endsAt: timeBlocks.endsAt,
        version: timeBlocks.version,
        // Without the block itself, which counts if it has not ended.
        more: sql<number>`greatest(count(*) filter (where ${ahead}) over (partition by ${timeBlocks.taskId}) - 1, 0)::int`,
      })
      .from(timeBlocks)
      .innerJoin(tasks, eq(tasks.id, timeBlocks.taskId))
      .where(and(isAnyOf(timeBlocks.taskId, data.taskIds), notTrashed(tasks)))
      .orderBy(
        timeBlocks.taskId,
        desc(ahead),
        sql`case when ${ahead} then ${timeBlocks.startsAt} end asc`,
        desc(timeBlocks.startsAt),
        asc(timeBlocks.id),
      );
    return ok(
      Object.fromEntries(rows.map(({ taskId, ...block }) => [taskId, block])),
    );
  });
}

/**
 * When the next block ends, or null if none is left: what is shown as planned
 * or not planned changes then.
 */
export async function nextBlockEnd(
  _by: Author,
  input: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<Date | null>> {
  const { data, failure } = parse(atSchema, input);
  if (failure) return failure;
  const now = data.now ?? new Date();

  return withoutQueryDetails(async () => {
    const [row] = await db
      .select({ endsAt: timeBlocks.endsAt })
      .from(timeBlocks)
      .where(gt(timeBlocks.endsAt, now))
      .orderBy(asc(timeBlocks.endsAt))
      .limit(1);
    return ok(row?.endsAt ?? null);
  });
}

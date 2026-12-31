// Focus sessions and breaks. At most one is running or paused. Time is decided by
// the database clock, as for every change. A running session whose time is up is
// completed at its planned end by the next read or write here, as a change of
// `system`: no job runs in the background.
import { and, asc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

import { instantOf, today } from "../../lib/due-date";
import {
  activeStatuses,
  asOf,
  isActive,
  roundsOf,
  type FocusKind,
  type FocusLengths,
} from "../../lib/focus";
import {
  focusChangeSchema,
  focusTotalsSchema,
  listFocusSchema,
  startFocusSchema,
} from "../../lib/focus-input";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { itemIdSchema } from "../../lib/task-input";
import type { AuditAction } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { auditLog, focusSessions, projects, tasks } from "../db/schema";

import { runChange, type Author, type Change } from "./change";
import { withoutQueryDetails } from "./query-error";
import { idOfAnotherKind, loadItem, type Items, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type InvalidReason,
  type Outcome,
  type ReadResult,
  type WriteResult,
} from "./results";
import { readFocusLengths, readTimeZone } from "./user-settings";

export type FocusSession = Items["focus_session"];

export type ListedSession = FocusSession & {
  /** Null without a task, and for a task in the trash. */
  title: string | null;
  projectColor: string | null;
  taskInTrash: boolean;
};

export type FocusState = {
  now: Date;
  session: ListedSession | null;
  lengths: FocusLengths;
  rounds: number;
  suggested: FocusKind;
};

/** Another session is running or paused. It is never replaced by itself. */
export type AlreadyActive = { status: "already_active"; current: FocusSession };

/** How long a read waits for its turn to complete a session. */
const SETTLE_WAIT_MS = 1_000;

const plannedEndSql = sql`(${focusSessions.startedAt} + make_interval(secs => ${focusSessions.plannedSeconds} + ${focusSessions.pausedSeconds}))`;

const isDue = (now: SQL) =>
  and(eq(focusSessions.status, "running"), sql`${plannedEndSql} <= ${now}`);

const active = inArray(focusSessions.status, [...activeStatuses]);

async function findDue(read: Reader, now: SQL) {
  const [due] = await read
    .select({ id: focusSessions.id })
    .from(focusSessions)
    .where(isDue(now))
    .limit(1);
  return due?.id;
}

/** Completes the running session if its time is up. Several callers do it once. */
async function settle(db: Database, lockTimeoutMs?: number) {
  const found = await withoutQueryDetails(() => findDue(db, sql`clock_timestamp()`));
  if (!found) return;
  await runChange<true>(
    "system",
    db,
    async (change) => {
      // Another request may have been first.
      const due = await findDue(change.read, change.now);
      if (due) {
        await change.update("complete", "focus_session", [due], {
          status: "completed",
          endedAt: plannedEndSql,
        });
      }
      return ok(true);
    },
    { lockTimeoutMs },
  );
}

// A read does not fail for this: it shows such a session as completed anyway.
async function settleForRead(db: Database) {
  try {
    await settle(db, SETTLE_WAIT_MS);
  } catch (error) {
    console.error(`A focus session was not completed: ${(error as Error).message}`);
  }
}

/** A change on a state in which no session is due. `now` has whole milliseconds. */
async function focusChange<F extends { status: string } = never>(
  by: Author,
  db: Database,
  run: (change: Change, now: SQL) => Promise<Outcome<FocusSession> | F>,
): Promise<WriteResult<FocusSession> | F> {
  for (;;) {
    await settle(db);
    const result = await runChange<FocusSession, F | { status: "due" }>(by, db, async (change) => {
      // Its time ran out while this waited for its turn.
      if (await findDue(change.read, change.now)) return { status: "due" };
      return run(change, sql`date_trunc('milliseconds', ${change.now})`);
    });
    if (result.status !== "due") return result as WriteResult<FocusSession> | F;
  }
}

const minutesSetting = {
  focus: "focusMinutes",
  short_break: "shortBreakMinutes",
  long_break: "longBreakMinutes",
} as const satisfies Record<FocusKind, keyof FocusLengths>;

export async function startFocus(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<FocusSession> | AlreadyActive> {
  const { data, failure } = parse(startFocusSchema, input);
  if (failure) return failure;
  const { id: givenId, kind, taskId, minutes } = data;

  return focusChange<AlreadyActive>(by, db, async (change, now) => {
    // The same request again, as for tasks. See `createTask`.
    if (givenId) {
      const existing = await loadItem(change.read, "focus_session", givenId);
      if (existing) return ok(existing);
      // It was removed: a late repetition must not bring it back.
      const [removed] = await change.read
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, "focus_session"), eq(auditLog.entityId, givenId)))
        .limit(1);
      if (removed) return notFound;
      if (await idOfAnotherKind(change.read, "focus_session", [givenId])) {
        return invalid("invalid_input", { fields: ["id"] });
      }
    }
    const [current] = await change.read.select().from(focusSessions).where(active).limit(1);
    if (current) return { status: "already_active", current };
    if (taskId) {
      if (kind !== "focus") return invalid("break_with_task", { fields: ["taskId"] });
      const task = await loadItem(change.read, "task", taskId);
      if (!task || task.deletedAt) return invalid("task_not_found", { fields: ["taskId"] });
      if (task.status !== "open") return invalid("task_completed", { fields: ["taskId"] });
    }
    const length = minutes ?? (await readFocusLengths(by, change.read))[minutesSetting[kind]];
    const id = await change.insert("focus_session", {
      ...(givenId && { id: givenId }),
      taskId: taskId ?? null,
      kind,
      status: "running",
      plannedSeconds: length * 60,
      startedAt: now,
    });
    return ok((await loadItem(change.read, "focus_session", id))!);
  });
}

type Step = {
  action: AuditAction;
  /** Already as the action would leave it, so a repeated request is harmless. */
  done?: (session: FocusSession) => boolean;
  /** Why the session does not allow it. */
  refuse(session: FocusSession): InvalidReason | undefined;
};

type Values = PgUpdateSetSource<typeof focusSessions>;

/** One action on a session that exists, at the version that the caller expects. */
async function sessionAction(
  by: Author,
  id: string,
  input: unknown,
  db: Database,
  /** Without `values`, the session is removed. */
  step: Step & { values?: (now: SQL) => Values },
): Promise<WriteResult<FocusSession>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(focusChangeSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  return focusChange<never>(by, db, async (change, now) => {
    const session = await loadItem(change.read, "focus_session", item.data);
    if (!session) return notFound;
    if (step.done?.(session)) return ok(session);
    if (data.expectedVersion !== undefined && session.version !== data.expectedVersion) {
      return { status: "conflict", current: session };
    }
    const reason = step.refuse(session);
    if (reason) return invalid(reason);
    if (!step.values) {
      await change.remove("focus_session", session.id);
      return ok(session);
    }
    await change.update(step.action, "focus_session", [session.id], step.values(now));
    return ok((await loadItem(change.read, "focus_session", session.id))!);
  });
}

export async function pauseFocus(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return sessionAction(by, id, input, db, {
    action: "update",
    done: (session) => session.status === "paused",
    refuse: (session) => (session.status === "running" ? undefined : "session_over"),
    values: (now) => ({ status: "paused", pausedAt: now }),
  });
}

// The pause that goes on at `now` joins those that are over.
const allPauses = (now: SQL) =>
  sql`${focusSessions.pausedSeconds} + coalesce(floor(extract(epoch from (${now} - ${focusSessions.pausedAt}))), 0)::int`;

export async function resumeFocus(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return sessionAction(by, id, input, db, {
    action: "update",
    done: (session) => session.status === "running",
    refuse: (session) => (session.status === "paused" ? undefined : "session_over"),
    values: (now) => ({ status: "running", pausedAt: null, pausedSeconds: allPauses(now) }),
  });
}

function end(status: "completed" | "cancelled", action: AuditAction) {
  return (by: Author, id: string, input: unknown = {}, db: Database = getDb()) =>
    sessionAction(by, id, input, db, {
      action,
      done: (session) => session.status === status,
      refuse: (session) => (isActive(session.status) ? undefined : "session_over"),
      values: (now) => ({
        status,
        endedAt: now,
        pausedAt: null,
        pausedSeconds: allPauses(now),
      }),
    });
}

/** Ends the session now. It counts with its real time without pauses. */
export const finishFocus = end("completed", "complete");
/** Ends the session without counting it. */
export const cancelFocus = end("cancelled", "update");

/** Removes a session that is over, and returns it as it was. Undoing brings it back. */
export async function removeFocus(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return sessionAction(by, id, input, db, {
    action: "delete",
    refuse: (session) => (isActive(session.status) ? "session_active" : undefined),
  });
}

/** The sessions with what is shown of their task. */
function listed(read: Pick<Database, "select">, where: SQL | undefined) {
  return read
    .select({
      session: focusSessions,
      title: tasks.title,
      projectColor: projects.color,
      deletedAt: tasks.deletedAt,
    })
    .from(focusSessions)
    .leftJoin(tasks, eq(tasks.id, focusSessions.taskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(where)
    .orderBy(asc(focusSessions.startedAt), asc(focusSessions.id));
}

type ListedRow = Awaited<ReturnType<typeof listed>>[number];

function toListed(now: Date) {
  return ({ session, title, projectColor, deletedAt }: ListedRow): ListedSession => ({
    ...asOf(session, now),
    title: deletedAt ? null : title,
    projectColor: deletedAt ? null : projectColor,
    taskInTrash: !!deletedAt,
  });
}

/** Those that started on this day in the zone. */
function onDay(date: string, timeZone: string) {
  const startOf = (day: string) => instantOf(day, "00:00", timeZone);
  return and(
    gte(focusSessions.startedAt, startOf(date)),
    lt(focusSessions.startedAt, startOf(addDays(date, 1) ?? lastDate)),
  );
}

async function serverTime(read: Pick<Database, "execute">) {
  const result = await read.execute<{ now: string }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as now`,
  );
  return new Date(Number(result.rows[0]!.now));
}

/** The active session, what the settings and the day say, and the server's time. */
export async function getFocus(by: Author, db: Database = getDb()): Promise<ReadResult<FocusState>> {
  await settleForRead(db);
  return withoutQueryDetails(() =>
    db.transaction(
      async (tx) => {
        const lengths = await readFocusLengths(by, tx);
        const zone = await readTimeZone(by, tx);
        const open = await listed(tx, active);
        const now = await serverTime(tx);
        const day = await listed(tx, onDay(today(now, zone), zone));
        const session = open.map(toListed(now)).find((found) => isActive(found.status));
        return ok({
          now,
          session: session ?? null,
          lengths,
          ...roundsOf(day.map(toListed(now))),
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

/** The sessions that started on this day of the user, by start. */
export async function listFocus(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<ListedSession[]>> {
  const { data, failure } = parse(listFocusSchema, input);
  if (failure) return failure;
  await settleForRead(db);
  return withoutQueryDetails(async () => {
    const zone = await readTimeZone(by, db);
    const rows = await listed(db, onDay(data.date, zone));
    return ok(rows.map(toListed(await serverTime(db))));
  });
}

/**
 * The completed focus seconds of each of these tasks that has some, those of its
 * subtasks included. Tasks in the trash neither have nor add any.
 */
export async function focusTotals(
  _by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<Record<string, number>>> {
  const { data, failure } = parse(focusTotalsSchema, input);
  if (failure) return failure;
  await settleForRead(db);
  return withoutQueryDetails(async () => {
    const ids = sql`${sql.param(data.taskIds)}::uuid[]`;
    // A session whose time is up but not yet written counts in full.
    const result = await db.execute<{ id: string; seconds: number }>(sql`
      select owner.id, sum(
        case when ${focusSessions.status} = 'completed'
          then least(${focusSessions.plannedSeconds}, floor(extract(epoch from
            (${focusSessions.endedAt} - ${focusSessions.startedAt}))) - ${focusSessions.pausedSeconds})
          else ${focusSessions.plannedSeconds}
        end)::int as seconds
      from ${focusSessions}
      join ${tasks} on ${tasks.id} = ${focusSessions.taskId} and ${tasks.deletedAt} is null
      join ${tasks} as owner
        on owner.id in (${tasks.id}, ${tasks.parentId}) and owner.deleted_at is null
      where owner.id = any(${ids}) and ${focusSessions.kind} = 'focus'
        and ${or(eq(focusSessions.status, "completed"), isDue(sql`clock_timestamp()`))}
      group by owner.id`);
    return ok(Object.fromEntries(result.rows.map((row) => [row.id, row.seconds])));
  });
}

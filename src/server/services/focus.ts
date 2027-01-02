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
  roundsFrom,
  roundsOf,
  type FocusKind,
  type FocusLengths,
} from "../../lib/focus";
import {
  focusChangeSchema,
  focusStatsSchema,
  focusTotalsSchema,
  listFocusSchema,
  startFocusSchema,
} from "../../lib/focus-input";
import { periodRange, sumFocus, type FocusStats } from "../../lib/focus-stats";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { itemIdSchema } from "../../lib/task-input";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import type { AuditAction } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { focusSessions, projects, tasks } from "../db/schema";

import type { Author } from "./actor";
import { runChange, type Change } from "./change";
import { withoutQueryDetails } from "./query-error";
import { loadItem, repeated, type Items, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  parseTarget,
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
  /** The task above its task, if that one is a subtask and not in the trash. */
  taskParentId: string | null;
};

export type FocusState = {
  now: Date;
  session: ListedSession | null;
  lengths: FocusLengths;
  rounds: number;
  suggested: FocusKind;
  /** The task of the last focus session of today, if it is still open. */
  lastTask: { id: string; title: string } | null;
};

/** Another session is running or paused. It is never replaced by itself. */
export type AlreadyActive = { status: "already_active"; current: FocusSession };

/** How long a read waits for its turn to complete a session. */
const SETTLE_WAIT_MS = 1_000;

const pausesSql = sql`${focusSessions.pausedMs} * interval '1 millisecond'`;

const plannedEndSql = sql`(${focusSessions.startedAt} + make_interval(secs => ${focusSessions.plannedSeconds}) + ${pausesSql})`;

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
async function settle(by: Author, db: Database, lockTimeoutMs?: number) {
  const found = await withoutQueryDetails(() => findDue(db, sql`clock_timestamp()`));
  if (!found) return;
  await runChange<true>(
    // The server does this itself, not who asked, and so without a token.
    { actor: "system", userId: by.userId },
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
async function settleForRead(by: Author, db: Database) {
  try {
    await settle(by, db, SETTLE_WAIT_MS);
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
    await settle(by, db);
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

/** Why a session of this kind cannot start on this task. */
async function refusedStart(read: Reader, kind: FocusKind, taskId: string | undefined) {
  if (!taskId) return null;
  if (kind !== "focus") return invalid("break_with_task", { fields: ["taskId"] });
  const task = await loadItem(read, "task", taskId);
  if (!task || task.deletedAt) return invalid("task_not_found", { fields: ["taskId"] });
  if (task.status !== "open") return invalid("task_completed", { fields: ["taskId"] });
  return null;
}

/**
 * Whether `startFocus` would take this input if nothing else were active. To ask
 * before the active session is ended for a new one.
 */
export async function checkStart(
  _by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<true>> {
  const { data, failure } = parse(startFocusSchema, input);
  if (failure) return failure;
  return withoutQueryDetails(async () => {
    const refused = await refusedStart(db, data.kind, data.taskId);
    return refused ?? ok(true);
  });
}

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
      const again = await repeated(change.read, "focus_session", givenId);
      if (again) return again;
    }
    const [current] = await change.read.select().from(focusSessions).where(active).limit(1);
    if (current) return { status: "already_active", current };
    const refused = await refusedStart(change.read, kind, taskId);
    if (refused) return refused;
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
  const { itemId, data, failure } = parseTarget(focusChangeSchema, id, input);
  if (failure) return failure;

  return focusChange<never>(by, db, async (change, now) => {
    const session = await loadItem(change.read, "focus_session", itemId);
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
    values: (now) => ({ status: "paused", pausedAt: notBefore(now) }),
  });
}

// The time to write for an action at `now`. The clock of the database can step
// back: nothing is written before the pause that goes on began, or without one
// before the start and the pauses, which the checks of the table would refuse.
const notBefore = (now: SQL) =>
  sql`greatest(${now}, coalesce(${focusSessions.pausedAt}, ${focusSessions.startedAt} + ${pausesSql}))`;

// The pause that goes on until `end` joins those that are over.
const allPauses = (end: SQL) =>
  sql`${focusSessions.pausedMs} + coalesce(round(extract(epoch from (${end} - ${focusSessions.pausedAt})) * 1000), 0)::bigint`;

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
    values: (now) => ({
      status: "running",
      pausedAt: null,
      pausedMs: allPauses(notBefore(now)),
    }),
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
        endedAt: notBefore(now),
        pausedAt: null,
        pausedMs: allPauses(notBefore(now)),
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
      parentId: tasks.parentId,
      taskStatus: tasks.status,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(focusSessions)
    .leftJoin(tasks, eq(tasks.id, focusSessions.taskId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(where)
    .orderBy(asc(focusSessions.startedAt), asc(focusSessions.id));
}

type ListedRow = Awaited<ReturnType<typeof listed>>[number];

function toListed(now: Date) {
  return ({ session, title, projectColor, deletedAt, parentId }: ListedRow): ListedSession => ({
    ...asOf(session, now),
    title: deletedAt ? null : title,
    projectColor: deletedAt ? null : projectColor,
    taskInTrash: !!deletedAt,
    taskParentId: deletedAt ? null : parentId,
  });
}

/** A stored name that this runtime does not know must not fail a read. */
const zoneOf = async (by: Author, read: Pick<Database, "select">) =>
  parseTimeZone(await readTimeZone(by, read)) ?? defaultTimeZone;

/** The first instant of this day in the zone, and of the next one. */
function dayBounds(date: string, timeZone: string) {
  const startOf = (day: string) => instantOf(day, "00:00", timeZone);
  return [startOf(date), startOf(addDays(date, 1) ?? lastDate)] as const;
}

/** Those that started on this day in the zone. */
function startedOn(date: string, timeZone: string) {
  const [from, to] = dayBounds(date, timeZone);
  return and(gte(focusSessions.startedAt, from), lt(focusSessions.startedAt, to));
}

/** Those that ended since `from`, as they are at `now`. */
function endedSince(from: Date, now: Date) {
  // A due one that is not written yet ends at its planned end.
  const end = sql`coalesce(${focusSessions.endedAt},
    case when ${isDue(sql`${now.toISOString()}::timestamptz`)} then ${plannedEndSql} end)`;
  return sql`${end} >= ${from.toISOString()}::timestamptz`;
}

async function serverTime(read: Pick<Database, "execute">) {
  const result = await read.execute<{ now: string }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as now`,
  );
  return new Date(Number(result.rows[0]!.now));
}

/** The active session, what the settings and the day say, and the server's time. */
export async function getFocus(by: Author, db: Database = getDb()): Promise<ReadResult<FocusState>> {
  await settleForRead(by, db);
  return withoutQueryDetails(() =>
    db.transaction(
      async (tx) => {
        const lengths = await readFocusLengths(by, tx);
        const zone = await zoneOf(by, tx);
        const open = await listed(tx, active);
        const now = await serverTime(tx);
        const [midnight] = dayBounds(today(now, zone), zone);
        // For the rounds, a session over midnight belongs to the day it ended on.
        const rows = await listed(tx, endedSince(roundsFrom(midnight, now), now));
        const ended = rows
          .map((row) => ({ ...toListed(now)(row), taskStatus: row.taskStatus }))
          .sort((a, b) => a.endedAt!.getTime() - b.endedAt!.getTime());
        // These reach back to midnight at least.
        const last = ended.findLast((each) => each.kind === "focus" && each.endedAt! >= midnight);
        const session = open.map(toListed(now)).find((found) => isActive(found.status));
        return ok({
          now,
          session: session ?? null,
          lengths,
          ...roundsOf(ended),
          lastTask:
            last?.title != null && last.taskStatus === "open"
              ? { id: last.taskId!, title: last.title }
              : null,
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

/** One session, running or over, as it is stored. */
export async function getSession(
  _by: Author,
  id: string,
  db: Database = getDb(),
): Promise<ReadResult<FocusSession>> {
  const item = parse(itemIdSchema, id);
  if (item.failure) return item.failure;
  return withoutQueryDetails(async () => {
    const session = await loadItem(db, "focus_session", item.data);
    return session ? ok(session) : notFound;
  });
}

/** The sessions that started on this day of the user, by start. */
export async function listFocus(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<ListedSession[]>> {
  const { data, failure } = parse(listFocusSchema, input);
  if (failure) return failure;
  await settleForRead(by, db);
  return withoutQueryDetails(async () => {
    const rows = await listed(db, startedOn(data.date, await zoneOf(by, db)));
    return ok(rows.map(toListed(await serverTime(db))));
  });
}

/**
 * The completed focus seconds of each of these tasks that has some, those of its
 * subtasks included, and of a series those of its dates that are tasks of their
 * own. Tasks in the trash neither have nor add any.
 */
export async function focusTotals(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<Record<string, number>>> {
  const { data, failure } = parse(focusTotalsSchema, input);
  if (failure) return failure;
  await settleForRead(by, db);
  return withoutQueryDetails(async () => {
    const ids = sql`${sql.param(data.taskIds)}::uuid[]`;
    // A session whose time is up but not yet written counts in full.
    const result = await db.execute<{ id: string; seconds: number }>(sql`
      select owner.id, sum(
        case when ${focusSessions.status} = 'completed'
          then least(${focusSessions.plannedSeconds}, floor(extract(epoch from
            (${focusSessions.endedAt} - ${focusSessions.startedAt})) - ${focusSessions.pausedMs} / 1000.0))
          else ${focusSessions.plannedSeconds}
        end)::int as seconds
      from ${focusSessions}
      join ${tasks} on ${tasks.id} = ${focusSessions.taskId} and ${tasks.deletedAt} is null
      left join ${tasks} as above on above.id = ${tasks.parentId}
      join ${tasks} as owner
        on owner.id in (${tasks.id}, ${tasks.parentId}, ${tasks.seriesId}, above.series_id)
        and owner.deleted_at is null
      where owner.id = any(${ids}) and ${focusSessions.kind} = 'focus'
        and ${or(eq(focusSessions.status, "completed"), isDue(sql`clock_timestamp()`))}
      group by owner.id`);
    return ok(Object.fromEntries(result.rows.map((row) => [row.id, row.seconds])));
  });
}

/**
 * Where the focus time of a week or month went, compared with the one before,
 * and the sessions of any kind that reach into it.
 */
export async function focusStats(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<FocusStats & { list: ListedSession[] }>> {
  const { data, failure } = parse(focusStatsSchema, input);
  if (failure) return failure;
  await settleForRead(by, db);
  return withoutQueryDetails(() =>
    db.transaction(
      async (tx) => {
        const zone = await zoneOf(by, tx);
        const now = await serverTime(tx);
        const range = periodRange(data.period, now, zone);
        const rows = await listed(
          tx,
          and(
            lt(focusSessions.startedAt, new Date(range.end)),
            or(endedSince(new Date(range.previousStart), now), active),
          ),
        );
        const found = rows.map((row) => {
          const session = toListed(now)(row);
          const project = session.taskInTrash ? null : row;
          return {
            session,
            counted: {
              ...session,
              projectId: project?.projectId ?? null,
              projectName: project?.projectName ?? null,
            },
          };
        });
        return ok({
          ...sumFocus(
            found.map(({ counted }) => counted),
            data.period,
            now,
            zone,
          ),
          list: found
            .map(({ session }) => session)
            .filter(
              ({ startedAt, endedAt }) =>
                startedAt.getTime() >= range.start || !endedAt || endedAt.getTime() > range.start,
            ),
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

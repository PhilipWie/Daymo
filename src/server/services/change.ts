// The only module that writes to projects, tasks, tags, task_tags, events,
// event_exceptions, event_completions, time_blocks, focus_sessions and audit_log.
// A lint rule rejects such writes elsewhere. Services get read access and the
// methods of `Change`, which record the state before and after every write.
import { randomUUID } from "node:crypto";

import { and, eq, isNotNull, lt, or, sql, SQL } from "drizzle-orm";
import type { PgInsertValue, PgUpdateSetSource } from "drizzle-orm/pg-core";

import type { AuditAction, AuditedEntity } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import {
  auditLog,
  eventCompletions,
  eventExceptions,
  events,
  tags,
  tasks,
  taskTags,
} from "../db/schema";

import type { Author } from "./actor";
import { kindNames, kindOf, kinds } from "./kinds";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf, loadItem, loadItems, tagNamed, type Items, type Reader } from "./records";
import { notFound, ok, type Outcome, type WriteResult } from "./results";
import type { EventException, EventExceptions, ExceptionTimes } from "./series";
import { same, touchedOnly } from "./snapshot";

// Arbitrary, but it must stay the same across releases.
const LOCK_ID = 3_270_003;
const AUDIT_BATCH = 1_000;
/** How many changes lose their content in one transaction. */
const FORGET_BATCH = 200;

/**
 * The history is kept for 6 months. Changes that are older than this are not
 * listed, cannot be undone and lose their content.
 */
export const historyStart = sql`(now() - interval '6 months')`;

type Table<E extends AuditedEntity> = (typeof kinds)[E]["table"];

export type Change = {
  read: Reader;
  /** The time of this action, taken once it was its turn. */
  now: SQL;
  /** Returns the ID of the new item. */
  insert<E extends AuditedEntity>(entity: E, values: PgInsertValue<Table<E>>): Promise<string>;
  /** Writes only the items for which a value differs. */
  update<E extends AuditedEntity>(
    action: AuditAction,
    entity: E,
    ids: string[],
    values: PgUpdateSetSource<Table<E>>,
  ): Promise<void>;
  setTaskTags(action: AuditAction, taskId: string, tagIds: string[]): Promise<void>;
  /** Makes these the exceptions of the event. Writes only the dates that differ. */
  setEventExceptions(
    action: AuditAction,
    eventId: string,
    exceptions: EventExceptions,
  ): Promise<void>;
  /**
   * Makes these the completed occurrences of the series. Writes only the dates
   * that differ. `now` completes at the time of this action.
   */
  setEventCompletions(
    action: AuditAction,
    eventId: string,
    completions: Record<string, string | SQL>,
  ): Promise<void>;
  /**
   * The IDs for a set of tags, given by ID and by name. Missing names become new
   * tags. Null if an ID does not exist.
   */
  resolveTags(tagIds: string[], names: string[]): Promise<string[] | null>;
  /** Removes the tag from all tasks, also from those in the trash, and deletes it. */
  deleteTag(tagId: string): Promise<void>;
  /**
   * Deletes items for good, and removes their content from the history. The
   * caller has to leave no reference to them behind, except those of kinds with
   * `detached`, which are cleared here.
   */
  purge(ids: Partial<Record<AuditedEntity, string[]>>): Promise<void>;
  /** Deletes an item that nothing refers to, and keeps its content in the history. */
  remove(entity: AuditedEntity, id: string): Promise<void>;
  /** Marks this action as the undo of another change, in its audit rows. */
  undoes(changeId: string): void;
};

// Two instants are the same value, also as two objects.
const differs = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() !== b.getTime() : a !== b;

function exceptionRow(eventId: string, occurrenceDate: string, exception: EventException) {
  if (exception.cancelled) return { eventId, occurrenceDate, cancelled: true };
  const times = exception as Partial<ExceptionTimes>;
  return {
    eventId,
    occurrenceDate,
    cancelled: false,
    title: exception.title,
    notes: exception.notes,
    allDay: times.allDay,
    ...(times.allDay === false && {
      startsAt: new Date(times.startsAt!),
      endsAt: new Date(times.endsAt!),
      timezone: times.timezone,
    }),
    ...(times.allDay === true && { startDate: times.startDate, endDate: times.endDate }),
  };
}

type Tracked = {
  entity: AuditedEntity;
  id: string;
  action: AuditAction;
  before: Items[AuditedEntity] | null;
};

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function recorder(tx: Transaction, now: SQL) {
  // The first action and state of each item count.
  const tracked = new Map<string, Tracked>();
  const isTracked = (id: string) => tracked.has(id);
  let undoOf: string | null = null;

  function remember(action: AuditAction, entity: AuditedEntity, items: Items[AuditedEntity][]) {
    for (const before of items) {
      if (!isTracked(before.id)) {
        tracked.set(before.id, { entity, id: before.id, action, before });
      }
    }
  }

  async function track(action: AuditAction, entity: AuditedEntity, ids: string[]) {
    const fresh = ids.filter((id) => !isTracked(id));
    remember(action, entity, await loadItems(tx, entity, fresh));
  }

  // Changes the tags of a task, so it gets a new version.
  const touch = (ids: string[]) =>
    tx
      .update(tasks)
      .set({ updatedAt: sql`now()` })
      .where(isAnyOf(tasks.id, ids));

  const change: Change = {
    read: tx,
    now,

    undoes(changeId) {
      undoOf = changeId;
    },

    async insert(entity, values) {
      // Typed as one of them: they share the columns that are used here.
      const table = kindOf(entity).table as typeof tags;
      const derived = kindOf(entity).derive?.(values as Record<string, unknown>);
      const [row] = await tx
        .insert(table)
        .values({
          createdAt: now,
          ...(values as typeof tags.$inferInsert),
          ...derived,
          updatedAt: now,
        })
        .returning({ id: table.id });
      const { id } = row!;
      tracked.set(id, { entity, id, action: "create", before: null });
      return id;
    },

    async update(action, entity, ids, values) {
      const wanted = Object.entries(values);
      const changed = (await loadItems(tx, entity, ids)).filter((item) =>
        wanted.some(
          ([key, value]) =>
            value !== undefined &&
            (value instanceof SQL || differs((item as Record<string, unknown>)[key], value)),
        ),
      );
      if (changed.length === 0) return;
      remember(action, entity, changed);
      // Typed as one of them: they share the columns that are used here.
      const table = kindOf(entity).table as typeof tags;
      const write = (ids: string[], more?: Record<string, unknown>) =>
        tx
          .update(table)
          .set({ ...(values as PgUpdateSetSource<typeof tags>), ...more })
          .where(isAnyOf(table.id, ids));
      const { derive } = kindOf(entity);
      if (!derive) {
        await write(changed.map((item) => item.id));
        return;
      }
      // Each item has its own values, from what it will be.
      for (const item of changed) {
        const given = Object.fromEntries(wanted.filter(([, value]) => value !== undefined));
        await write([item.id], derive({ ...item, ...given }));
      }
    },

    async setEventExceptions(action, eventId, exceptions) {
      const event = (await loadItem(tx, "event", eventId))!;
      const dates = [
        ...new Set([...Object.keys(event.exceptions), ...Object.keys(exceptions)]),
      ].filter((date) => !same(event.exceptions[date], exceptions[date]));
      if (dates.length === 0) return;
      await track(action, "event", [eventId]);
      await tx
        .delete(eventExceptions)
        .where(
          and(
            eq(eventExceptions.eventId, eventId),
            sql`${eventExceptions.occurrenceDate} = any(${sql.param(dates)}::date[])`,
          ),
        );
      const rows = dates.flatMap((date) =>
        exceptions[date] ? [exceptionRow(eventId, date, exceptions[date])] : [],
      );
      if (rows.length > 0) await tx.insert(eventExceptions).values(rows);
      // An event that this action created keeps its first version.
      if (tracked.get(eventId)!.before) {
        await tx.update(events).set({ updatedAt: sql`now()` }).where(eq(events.id, eventId));
      }
    },

    async setEventCompletions(action, eventId, completions) {
      const event = (await loadItem(tx, "event", eventId))!;
      const dates = [
        ...new Set([...Object.keys(event.completions), ...Object.keys(completions)]),
      ].filter((date) => !same(event.completions[date], completions[date]));
      if (dates.length === 0) return;
      await track(action, "event", [eventId]);
      await tx
        .delete(eventCompletions)
        .where(
          and(
            eq(eventCompletions.eventId, eventId),
            sql`${eventCompletions.occurrenceDate} = any(${sql.param(dates)}::date[])`,
          ),
        );
      const rows = dates.flatMap((occurrenceDate) => {
        const at = completions[occurrenceDate];
        if (!at) return [];
        const completedAt = at instanceof SQL ? at : new Date(at);
        return [{ eventId, occurrenceDate, completedAt }];
      });
      // Not all in one statement, which takes a limited number of parameters.
      for (let start = 0; start < rows.length; start += AUDIT_BATCH) {
        await tx.insert(eventCompletions).values(rows.slice(start, start + AUDIT_BATCH));
      }
      // An event that this action created keeps its first version.
      if (tracked.get(eventId)!.before) {
        await tx.update(events).set({ updatedAt: sql`now()` }).where(eq(events.id, eventId));
      }
    },

    async setTaskTags(action, taskId, tagIds) {
      const task = (await loadItem(tx, "task", taskId))!;
      const added = tagIds.filter((id) => !task.tagIds.includes(id));
      const removed = task.tagIds.filter((id) => !tagIds.includes(id));
      if (added.length === 0 && removed.length === 0) return;
      await track(action, "task", [taskId]);
      if (removed.length > 0) {
        await tx
          .delete(taskTags)
          .where(and(eq(taskTags.taskId, taskId), isAnyOf(taskTags.tagId, removed)));
      }
      if (added.length > 0) {
        await tx.insert(taskTags).values(added.map((tagId) => ({ taskId, tagId })));
      }
      // A task that this action created keeps its first version.
      if (tracked.get(taskId)!.before) await touch([taskId]);
    },

    async resolveTags(tagIds, names) {
      const found = tagIds.length
        ? await tx.select({ id: tags.id }).from(tags).where(isAnyOf(tags.id, tagIds))
        : [];
      if (found.length !== tagIds.length) return null;
      const ids = new Set(tagIds);
      // One after the other: two spellings of one new name make one tag.
      for (const name of names) {
        ids.add((await tagNamed(tx, name)) ?? (await change.insert("tag", { name })));
      }
      return [...ids].sort();
    },

    async deleteTag(tagId) {
      const links = await tx
        .select({ taskId: taskTags.taskId })
        .from(taskTags)
        .where(eq(taskTags.tagId, tagId));
      const taskIds = links.map((link) => link.taskId);
      await track("update", "task", taskIds);
      await track("delete", "tag", [tagId]);
      if (taskIds.length > 0) {
        await tx.delete(taskTags).where(eq(taskTags.tagId, tagId));
        await touch(taskIds);
      }
      await tx.delete(tags).where(eq(tags.id, tagId));
    },

    async purge(ids) {
      // What is part of these items goes with them.
      const all = { ...ids };
      const former = new Map<AuditedEntity, string[]>();
      for (const entity of kindNames()) {
        const { owner, table } = kindOf(entity);
        if (!owner) continue;
        const owners = ids[owner.kind];
        if (!owners?.length) continue;
        const parts = await tx
          .select({ id: table.id })
          .from(table)
          .where(isAnyOf(owner.column, owners));
        all[entity] = [...new Set([...(all[entity] ?? []), ...parts.map((part) => part.id as string)])];
        // Also those that were removed earlier: only the history knows them.
        const named = (state: typeof auditLog.before | typeof auditLog.after) =>
          sql`${state} ->> ${owner.field} = any(${sql.param(owners)}::text[])`;
        const known = await tx
          .selectDistinct({ id: auditLog.entityId })
          .from(auditLog)
          .where(
            and(
              eq(auditLog.entityType, entity),
              or(named(auditLog.before), named(auditLog.after)),
            ),
          );
        former.set(entity, known.map((row) => row.id));
      }
      // Items that stay lose their reference, as a change of this action. It also
      // must not stay in their history.
      for (const entity of kindNames()) {
        const { detached, table } = kindOf(entity);
        const gone = detached && all[detached.kind];
        if (!detached || !gone?.length) continue;
        const { field, column } = detached;
        const staying = await tx
          .select({ id: table.id })
          .from(table)
          .where(isAnyOf(column, gone));
        const ids = staying.map((item) => item.id as string);
        await change.update("update", entity, ids, { [field]: null });
        for (const id of ids) {
          const item = tracked.get(id)!;
          item.before = item.before && { ...item.before, [field]: null };
        }
        const named = (state: typeof auditLog.before | typeof auditLog.after) =>
          sql`${state} ->> ${field} = any(${sql.param(gone)}::text[])`;
        const cleared = (state: typeof auditLog.before | typeof auditLog.after) =>
          sql`case when ${named(state)}
            then jsonb_set(${state}, array[${field}], 'null') else ${state} end`;
        await tx
          .update(auditLog)
          .set({ before: cleared(auditLog.before), after: cleared(auditLog.after) })
          .where(
            and(
              eq(auditLog.entityType, entity),
              or(named(auditLog.before), named(auditLog.after)),
            ),
          );
      }
      const going = kindNames().flatMap((entity) =>
        all[entity]?.length ? [{ entity, ids: all[entity] }] : [],
      );
      // In the order of the registry: what refers goes first.
      for (const { entity, ids } of going) {
        const { table, links } = kindOf(entity);
        for (const link of links ?? []) {
          await tx.delete(link.table).where(isAnyOf(link.column, ids));
        }
        // In one statement, so that parents and subtasks can go together.
        await tx.delete(table).where(isAnyOf(table.id, ids));
      }
      // The text must not stay in the database, so only the facts remain.
      const forget = (entity: AuditedEntity, ids: string[]) =>
        tx
          .update(auditLog)
          .set({ before: null, after: null })
          .where(and(eq(auditLog.entityType, entity), isAnyOf(auditLog.entityId, ids)));
      for (const [entity, ids] of former) await forget(entity, ids);
      for (const { entity, ids } of going) {
        await forget(entity, ids);
        // Its own row has no content either: there is no state before or after.
        for (const id of ids) tracked.set(id, { entity, id, action: "delete", before: null });
      }
    },

    async remove(entity, id) {
      await track("delete", entity, [id]);
      const { table } = kindOf(entity);
      await tx.delete(table).where(eq(table.id, id));
    },
  };

  /** Writes one audit row for each changed item and returns their shared ID. */
  async function writeAudit(by: Author): Promise<string | null> {
    if (tracked.size === 0) return null;
    const changeId = randomUUID();
    const after = new Map<string, Items[AuditedEntity]>();
    for (const entity of kindNames()) {
      const ids = [...tracked.values()].filter((item) => item.entity === entity);
      for (const item of await loadItems(
        tx,
        entity,
        ids.map((item) => item.id),
      )) {
        after.set(item.id, item);
      }
    }
    const rows = [...tracked.values()].map(({ entity, id, action, before }) => ({
      changeId,
      actor: by.actor,
      tokenId: by.tokenId ?? null,
      action,
      entityType: entity,
      entityId: id,
      ...touchedOnly(before, after.get(id) ?? null),
      createdAt: now,
      undoOf,
    }));
    for (let start = 0; start < rows.length; start += AUDIT_BATCH) {
      await tx.insert(auditLog).values(rows.slice(start, start + AUDIT_BATCH));
    }
    return changeId;
  }

  return { change, writeAudit };
}

/**
 * Removes the content of all changes older than the history is kept. Their rows
 * stay with their facts, as for items that were deleted for good. A change is
 * emptied as a whole. Returns the number of changes.
 */
export function forgetOldChanges(db: Database = getDb(), batch = FORGET_BATCH): Promise<number> {
  return withoutQueryDetails(async () => {
    let total = 0;
    for (;;) {
      const count = await db.transaction(async (tx) => {
        // As an action, so that no undo reads a change that is being emptied.
        await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_ID})`);
        // All rows of a change have the same time.
        const old = await tx
          .selectDistinct({ changeId: auditLog.changeId })
          .from(auditLog)
          .where(
            and(
              lt(auditLog.createdAt, historyStart),
              or(isNotNull(auditLog.before), isNotNull(auditLog.after)),
            ),
          )
          .limit(batch);
        if (old.length === 0) return 0;
        const ids = old.map((row) => row.changeId);
        await tx
          .update(auditLog)
          .set({ before: null, after: null })
          .where(isAnyOf(auditLog.changeId, ids));
        return ids.length;
      });
      if (count === 0) return total;
      total += count;
    }
  });
}

/** Carries a failure out of the transaction, which rolls it back. */
class Rejected {
  constructor(readonly outcome: unknown) {}
}

/**
 * Runs one action of a user in a transaction, together with its audit rows.
 * Actions take turns: they all hold one lock until they commit, so what an
 * action reads cannot change before it writes, and they cannot deadlock. One
 * user needs no more.
 */
export function runChange<T, F extends { status: string } = never>(
  by: Author,
  db: Database,
  run: (change: Change) => Promise<Outcome<T> | NoInfer<F>>,
  /** `lockTimeoutMs` shortens the wait for the turn. */
  { lockTimeoutMs }: { lockTimeoutMs?: number } = {},
): Promise<WriteResult<T> | F> {
  return withoutQueryDetails(async () => {
    try {
      return await db.transaction(async (tx) => {
        if (lockTimeoutMs) {
          await tx.execute(sql`select set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`);
        }
        await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_ID})`);
        // Not `now()`: that is the start of the transaction, before the wait.
        const clock = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);
        const { change, writeAudit } = recorder(tx, sql`${clock.rows[0]!.now}::timestamptz`);
        const outcome = await run(change);
        if (outcome.status !== "ok") throw new Rejected(outcome);
        const { value } = outcome as { value: T };
        return { status: "ok" as const, value, changeId: await writeAudit(by) };
      });
    } catch (error) {
      if (error instanceof Rejected) return error.outcome as WriteResult<T>;
      throw error;
    }
  });
}

/**
 * An action on one existing item: finds it, checks the expected version and
 * returns the item as it is afterwards. Items in the trash are not found, unless
 * `withTrashed` is set. An item that is `done`, already as the action would
 * leave it, is returned without a version check: there is nothing to overwrite.
 */
export function changeItem<E extends AuditedEntity>(
  by: Author,
  db: Database,
  target: {
    entity: E;
    id: string;
    expectedVersion?: number;
    withTrashed?: boolean;
    done?: (item: Items[E]) => boolean;
  },
  run: (change: Change, item: Items[E]) => Promise<Outcome<Items[E]> | void>,
): Promise<WriteResult<Items[E]>> {
  const { entity, id, expectedVersion, withTrashed, done } = target;
  return runChange<Items[E]>(by, db, async (change) => {
    const item = await loadItem(change.read, entity, id);
    if (!item || (!withTrashed && "deletedAt" in item && item.deletedAt)) return notFound;
    if (done?.(item)) return ok(item);
    if (expectedVersion !== undefined && item.version !== expectedVersion) {
      return { status: "conflict", current: item };
    }
    // A deleted item is returned as it was.
    return (await run(change, item)) ?? ok((await loadItem(change.read, entity, id)) ?? item);
  });
}

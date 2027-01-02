// Takes back one change, completely or not at all. It writes back only the
// fields that the change had modified, as a change of its own.
import { asc, eq, getTableColumns, sql } from "drizzle-orm";

import { itemIdSchema } from "../../lib/task-input";
import type { AuditAction, AuditedEntity } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { auditLog } from "../db/schema";

import type { Author } from "./actor";
import { historyStart, runChange, type Change } from "./change";
import { shower, titleText, titleValue } from "./history-values";
import { statesOf } from "./item-states";
import { kindNames, kindOf, type ItemKind } from "./kinds";
import {
  after,
  columnValues,
  NOW,
  Refusal,
  type Plan,
  type Planned,
  type UndoRefusal,
} from "./kinds/kind";
import { positionIn, positionNear } from "./position";
import type { Reader } from "./queries";
import { notFound, ok, parse, type Invalid, type NotFound } from "./results";
import {
  conflictsOf,
  differences,
  differingKeys,
  isWholeItem,
  keyedFields,
  obstacleOf,
  same,
  type ChangedItem,
  type FieldConflict,
  type Keyed,
  type Snapshot,
} from "./snapshot";
import { undoneBy } from "./undo-links";

/** A conflict lists this many items and the total. */
export const MAX_CONFLICTS = 50;

export type { UndoRefusal };

export type Refused = { status: "refused"; reason: UndoRefusal; undoneBy?: string };

export type ItemConflict = {
  kind: AuditedEntity;
  id: string;
  title: string;
  fields: (FieldConflict & { truncated?: true })[];
};
export type Conflicted = { status: "conflict"; conflicts: ItemConflict[]; total: number };

export type UndoResult =
  /** `changeId` is the undo, null if there was nothing left to write. */
  | { status: "ok"; value: { undone: string }; changeId: string | null }
  | NotFound
  | Invalid
  | Refused
  | Conflicted;

type Failure = Refused | Conflicted;

// The action that says what the undo of a row does.
const inverse: Record<AuditAction, AuditAction> = {
  create: "trash",
  delete: "create",
  trash: "restore",
  restore: "trash",
  complete: "reopen",
  reopen: "complete",
  archive: "unarchive",
  unarchive: "archive",
  move: "move",
  update: "update",
};

/** The values that take back the changes of the rows. */
function planOf(rows: ChangedItem[], current: ReadonlyMap<string, Snapshot>): Plan {
  const plan = Object.fromEntries(
    kindNames().map((kind) => [kind, { updates: new Map(), returning: [], removed: [] }]),
  ) as unknown as Plan;
  const creations = new Map(
    kindNames().map((kind) => [kind, kindOf(kind).undo?.creation?.(rows)]),
  );

  for (const row of rows) {
    const { kind, id, before, after } = row;
    const { list, trash } = kindOf(kind);
    if (!after) {
      plan[kind].returning.push(before!);
      continue;
    }
    const now = current.get(id)!;
    if (!before && !trash) {
      plan[kind].removed.push(id);
      continue;
    }
    const item: Planned = { id, action: inverse[row.action], current: now, values: {} };
    item.whole = isWholeItem(row, rows);
    item.before = before ?? undefined;
    if (!before) {
      // It was created, so it goes into the trash.
      item.values = creations.get(kind)?.(now) ?? { deletedAt: NOW };
    } else {
      const changed = differences(before, after);
      for (const name of changed) {
        if (keyedFields.has(name)) {
          // Only the keys of this change go back, the others stay as they are.
          const value = { ...(now[name] as Keyed) };
          for (const key of differingKeys(before[name], after[name])) {
            const old = (before[name] as Keyed | undefined)?.[key];
            if (old === undefined) delete value[key];
            else value[key] = old;
          }
          item.values[name] = value;
        } else if (name !== "position") item.values[name] = before[name] ?? null;
      }
      if (list) {
        const moved = list.fields.some((name) => changed.includes(name));
        // A later move to another list leaves the old order without meaning.
        const sameList = list.fields.every((name) => same(now[name], after[name]));
        if (moved || (changed.includes("position") && sameList)) {
          item.place = before.position as string;
        }
      }
    }
    plan[kind].updates.set(id, item);
  }
  return plan;
}

/** Writes the planned values one item after the other. */
async function applyUpdates(change: Change, kind: ItemKind, updates: Map<string, Planned>) {
  const { table, list } = kindOf(kind);
  for (const item of updates.values()) {
    const values: Record<string, unknown> = columnValues(table, item, change.now);
    if (list && item.place !== undefined) {
      const siblings = list.of(after(item));
      values.position =
        item.place === null
          ? await positionIn(change.read, list.table, siblings, { id: item.id })
          : await positionNear(change.read, list.table, siblings, item.id, item.place);
    }
    await change.update(item.action, kind, [item.id], values);
  }
}

async function apply(change: Change, plan: Plan) {
  // What is referred to comes first.
  const order = kindNames().reverse();
  for (const kind of order) {
    const { table } = kindOf(kind);
    for (const item of plan[kind].returning) {
      // Newer than what anyone saw before it was deleted.
      const values = { ...item, version: (item.version as number) + 1 };
      await change.insert(
        kind,
        columnValues(table, { current: {}, values }, change.now) as Parameters<
          typeof change.insert<typeof kind>
        >[1],
      );
    }
  }
  for (const kind of order) {
    const hook = kindOf(kind).undo?.apply;
    if (hook) await hook(change, plan[kind].updates);
    else await applyUpdates(change, kind, plan[kind].updates);
  }
  // Last, when nothing gets linked to them any more.
  for (const kind of order) {
    const remove = kindOf(kind).undo?.remove;
    for (const id of plan[kind].removed) {
      if (remove) await remove(change, id);
      else await change.remove(kind, id);
    }
  }
}

async function describeConflicts(
  read: Reader,
  found: { row: ChangedItem; current: Snapshot; fields: FieldConflict[] }[],
): Promise<Conflicted> {
  const listed = found.slice(0, MAX_CONFLICTS);
  const show = await shower(
    read,
    listed.flatMap(({ row, current: now, fields }) => [
      titleValue(row.kind, now),
      ...fields.flatMap(({ field, written, current }): Parameters<typeof shower>[1] => [
        [row.kind, field, written],
        [row.kind, field, current],
      ]),
    ]),
  );
  const conflicts = listed.map(({ row, current, fields }): ItemConflict => ({
    kind: row.kind,
    id: row.id,
    title: titleText(show(...titleValue(row.kind, current)))!,
    fields: fields.map(({ field, written, current }) => {
      const from = show(row.kind, field, written);
      const to = show(row.kind, field, current);
      const cut = from.truncated || to.truncated;
      return {
        field,
        written: from.value,
        current: to.value,
        ...(cut ? { truncated: true as const } : {}),
      };
    }),
  }));
  return { status: "conflict", conflicts, total: found.length };
}

/**
 * Undoes a change from the history, completely or not at all. A field that the
 * change modified and that has another value by now is a conflict. Undoing a
 * creation moves the item into the trash. The undo is a change like any other,
 * so it can be undone too.
 */
export async function undoChange(
  by: Author,
  changeId: string,
  db: Database = getDb(),
): Promise<UndoResult> {
  const item = parse(itemIdSchema, changeId);
  if (item.failure) return item.failure;
  const id = item.data;

  // Actions take turns, so a second request sees the undo of the first one.
  const result = await runChange<{ undone: string }, Failure>(by, db, async (change) => {
    const { read } = change;
    const found = await read
      .select({
        ...getTableColumns(auditLog),
        expired: sql<boolean>`${auditLog.createdAt} < ${historyStart}`,
      })
      .from(auditLog)
      .where(eq(auditLog.changeId, id))
      .orderBy(asc(auditLog.seq));
    if (found.length === 0) return notFound;
    const earlier = (await undoneBy(read, [id])).get(id);
    if (earlier) return { status: "refused", reason: "already_undone", undoneBy: earlier };
    // Too old, also if its content is not removed yet.
    if (found[0]!.expired) return { status: "refused", reason: "too_old" };

    const rows = found.map(
      (row): ChangedItem => ({
        kind: row.entityType,
        id: row.entityId,
        action: row.action,
        before: row.before,
        after: row.after,
      }),
    );
    const { current, tagIds } = await statesOf(read, rows);
    const obstacle = obstacleOf(rows, current, tagIds);
    if (obstacle) return { status: "refused", reason: obstacle };

    const conflicting = rows.flatMap((row) => {
      const now = current.get(row.id);
      const fields = conflictsOf(row, now, { whole: isWholeItem(row, rows), tagIds });
      return fields.length > 0 ? [{ row, current: now!, fields }] : [];
    });
    if (conflicting.length > 0) return describeConflicts(read, conflicting);

    const plan = planOf(rows, current);
    try {
      // The kinds that are referred to first.
      for (const kind of kindNames().reverse()) await kindOf(kind).undo?.check?.(read, plan, by);
    } catch (error) {
      if (error instanceof Refusal) return { status: "refused", reason: error.reason };
      throw error;
    }
    await apply(change, plan);
    change.undoes(id);
    return ok({ undone: id });
  });
  return result as UndoResult;
}

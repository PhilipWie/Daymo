// Reads projects, tasks and tags. An item as returned here is also what the
// audit log stores, so it must be complete enough to restore it.
import { and, eq } from "drizzle-orm";

import type { AuditedEntity } from "../../lib/task-values";
import { auditLog } from "../db/schema";

import { kindNames, kinds, type ItemKind } from "./kinds";
import type { Reader } from "./queries";

export * from "./queries";

export type Items = {
  [K in ItemKind]: Awaited<ReturnType<(typeof kinds)[K]["load"]>>[number];
};

/** The items with these IDs in the same order, including trashed ones. */
export async function loadItems<E extends ItemKind>(
  read: Reader,
  entity: E,
  ids: string[],
): Promise<Items[E][]> {
  if (ids.length === 0) return [];
  // TypeScript does not connect the kind with the type of its items.
  const rows = (await kinds[entity].load(read, ids)) as Items[E][];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function loadItem<E extends ItemKind>(
  read: Reader,
  entity: E,
  id: string,
): Promise<Items[E] | undefined> {
  return (await loadItems(read, entity, [id]))[0];
}

/**
 * Whether an item of a kind other than `own` has one of these IDs, in the trash
 * or not. An ID names one item only, because what went into the trash with an
 * item is found by that ID alone.
 */
export async function idOfAnotherKind(read: Reader, own: ItemKind, ids: string[]) {
  for (const kind of kindNames()) {
    if (kind !== own && (await loadItems(read, kind, ids)).length > 0) return true;
  }
  return false;
}

/**
 * Whether the history has this ID. For an item that is not there, this means
 * that it was deleted for good, and the same request again must not bring it
 * back.
 */
export async function inHistory(read: Reader, entity: AuditedEntity, id: string) {
  const [row] = await read
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.entityType, entity), eq(auditLog.entityId, id)))
    .limit(1);
  return !!row;
}

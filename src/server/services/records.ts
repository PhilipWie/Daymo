// Reads projects, tasks and tags. An item as returned here is also what the
// audit log stores, so it must be complete enough to restore it.
import { kinds, type ItemKind } from "./kinds";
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

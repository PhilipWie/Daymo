// The items as the audit log stores them, and what an undo has to know about
// them. Without database access.
import type { AuditAction, AuditedEntity } from "../../lib/task-values";

/** An item as JSON, the form of `before` and `after`. */
export type Snapshot = Record<string, unknown>;

/** One audit row, as far as undoing is concerned. */
export type ChangedItem = {
  kind: AuditedEntity;
  id: string;
  action: AuditAction;
  before: Snapshot | null;
  after: Snapshot | null;
};

export type FieldConflict = {
  field: string;
  /** What the change had written. */
  written: unknown;
  /** What is there now. */
  current: unknown;
};

export const plain = (item: object): Snapshot => JSON.parse(JSON.stringify(item)) as Snapshot;

// Set by the database. Undoing never writes them back.
const technical = new Set(["id", "version", "createdAt", "updatedAt"]);

/** A column that an older snapshot lacks counts as null. */
export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The names of the fields that differ between the two, without technical ones. */
export function differences(a: Snapshot, b: Snapshot): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((name) => !technical.has(name) && !same(a[name], b[name]));
}

/** Whether the row is of an item that was deleted for good: no content is left. */
export const isPurged = (item: ChangedItem) => !item.before && !item.after;

/**
 * Whether undoing the row takes the whole item away: the change created it, or a
 * completion brought back the next occurrence, or one of its subtasks.
 */
export const isWholeItem = (item: ChangedItem, items: ChangedItem[]) =>
  !item.before || (item.action === "restore" && items.some((i) => i.action === "complete"));

/**
 * The fields that stand against undoing this row: a field that the change had
 * modified has another value now. If the whole item goes, every field counts,
 * except that a tag which was deleted since is no change of the item. The order
 * of a list never counts.
 */
export function conflictsOf(
  item: ChangedItem,
  current: Snapshot | undefined,
  { whole, tagIds }: { whole: boolean; tagIds: ReadonlySet<string> },
): FieldConflict[] {
  const { before } = item;
  let { after } = item;
  if (!after || !current) return [];
  if (whole && after.tagIds) {
    after = { ...after, tagIds: (after.tagIds as string[]).filter((id) => tagIds.has(id)) };
  }
  const written = after;
  const names = whole
    ? differences(written, current)
    : differences(before!, written).filter((name) => !same(current[name], written[name]));
  return names
    .filter((name) => name !== "position")
    .map((field) => ({
      field,
      written: written[field] ?? null,
      current: current[field] ?? null,
    }));
}

/** The tags that undoing the row would give back to a task. */
export function returningTags(item: ChangedItem): string[] {
  // Only items with tags have `tagIds`.
  if (!item.before || !item.after) return [];
  const after = (item.after.tagIds ?? []) as string[];
  return ((item.before.tagIds ?? []) as string[]).filter((id) => !after.includes(id));
}

export type Obstacle = "deleted_for_good" | "tag_deleted";

/**
 * Why a change can never be undone, as far as the items and tags show it.
 * `current` holds the items that exist, `tagIds` the tags.
 */
export function obstacleOf(
  items: ChangedItem[],
  current: ReadonlyMap<string, Snapshot>,
  tagIds: ReadonlySet<string>,
): Obstacle | undefined {
  if (items.some(isPurged)) return "deleted_for_good";
  // Undoing a deletion brings the tag back.
  const back = new Set(items.filter((i) => i.kind === "tag" && !i.after).map((i) => i.id));
  for (const item of items) {
    if (returningTags(item).some((id) => !tagIds.has(id) && !back.has(id))) return "tag_deleted";
    if (item.after && !current.has(item.id)) {
      return item.kind === "tag" ? "tag_deleted" : "deleted_for_good";
    }
  }
}

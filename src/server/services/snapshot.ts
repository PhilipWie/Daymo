// The items as the audit log stores them, and what an undo has to know about
// them. Without database access.
import { isActive } from "../../lib/focus";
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

/** Fields of former events that hold one value for each key, shown key by key. */
export const keyedFields: ReadonlySet<string> = new Set(["exceptions", "completions"]);
export type Keyed = Record<string, unknown>;

// The database stores the keys of an object in another order.
const ordered = (_: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;
// An empty object or list counts as nothing, as does a column that an older
// snapshot lacks.
const text = (value: unknown) => {
  const written = JSON.stringify(value ?? null, ordered);
  return written === "{}" || written === "[]" ? "null" : written;
};

export const same = (a: unknown, b: unknown) => text(a) === text(b);

/** Fields that hold a set of values, whose members change and conflict one by one. */
export const setFields: ReadonlySet<string> = new Set(["skippedDates"]);

const members = (value: unknown) => (value ?? []) as string[];

/** `current` with what the change from `before` to `after` did to it taken back. */
export function takenBack(current: unknown, before: unknown, after: unknown): string[] {
  const [old, written] = [new Set(members(before)), new Set(members(after))];
  const kept = members(current).filter((one) => old.has(one) || !written.has(one));
  const back = [...old].filter((one) => !written.has(one));
  return [...new Set([...kept, ...back])].sort();
}

/** The members that only one of the two has. */
export function differingMembers(a: unknown, b: unknown): string[] {
  const [from, to] = [new Set(members(a)), new Set(members(b))];
  return [...from, ...to].filter((one) => from.has(one) !== to.has(one)).sort();
}

/** The keys whose values differ between the two. */
export function differingKeys(a: unknown, b: unknown): string[] {
  const [from, to] = [(a ?? {}) as Keyed, (b ?? {}) as Keyed];
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  return [...keys].filter((key) => !same(from[key], to[key])).sort();
}

/** The values of these keys only. */
export const onKeys = (value: unknown, keys: string[]): Keyed =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const found = (value as Keyed | null | undefined)?.[key];
      return found === undefined ? [] : [[key, found]];
    }),
  );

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
  const names = whole ? differences(written, current) : differences(before!, written);
  return names
    .filter((name) => name !== "position")
    .flatMap((field) => {
      const [from, to] = [written[field] ?? null, current[field] ?? null];
      if (!whole && setFields.has(field)) {
        // Only the members that this change touched can stand against it.
        const touched = differingMembers(before![field], from);
        const later = new Set(differingMembers(from, to));
        if (!touched.some((one) => later.has(one))) return [];
      }
      return same(from, to) ? [] : [{ field, written: from, current: to }];
    });
}

/** The tags that undoing the row would give back to a task. */
export function returningTags(item: ChangedItem): string[] {
  // Only items with tags have `tagIds`.
  if (!item.before || !item.after) return [];
  const after = (item.after.tagIds ?? []) as string[];
  return ((item.before.tagIds ?? []) as string[]).filter((id) => !after.includes(id));
}

export type Obstacle =
  | "deleted_for_good"
  | "tag_deleted"
  | "session_removed"
  | "session_not_undoable";

/**
 * Whether the row removed a session that was over, or brought one back. Only
 * those can be undone: taking back anything else could make a second active
 * session, or count time that nobody worked.
 */
const isRemovalOrReturn = ({ before, after }: ChangedItem) =>
  (!before || !after) && !isActive((before ?? after)!.status);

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
  if (items.some((i) => i.kind === "focus_session" && !isRemovalOrReturn(i))) {
    return "session_not_undoable";
  }
  // Undoing a deletion brings the tag back.
  const back = new Set(items.filter((i) => i.kind === "tag" && !i.after).map((i) => i.id));
  for (const item of items) {
    if (returningTags(item).some((id) => !tagIds.has(id) && !back.has(id))) return "tag_deleted";
    if (item.after && !current.has(item.id)) {
      if (item.kind === "focus_session") return "session_removed";
      return item.kind === "tag" ? "tag_deleted" : "deleted_for_good";
    }
  }
}

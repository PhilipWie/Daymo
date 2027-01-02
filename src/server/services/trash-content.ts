// What belongs to an item in the trash, and therefore goes when it is deleted for
// good. Without database access.
import { createHash } from "node:crypto";

type Trashed = { id: string; trashedWith: string | null };
type Occurrence = Trashed & { previousId: string | null };

/**
 * Only of old data: whether reopening the previous occurrence took this one back. It is marked
 * with that task, but restoring that task does not bring it along.
 */
export const isWithdrawn = (task: Occurrence) =>
  !!task.trashedWith && task.trashedWith === task.previousId;

/**
 * Whether the task in the trash is an entry of its own: the user put it there,
 * or it was taken back and the previous occurrence is not in the trash. Without
 * an entry nobody could delete it. `trashed` are the IDs of the trashed tasks.
 */
export const isEntry = (task: Occurrence, trashed: ReadonlySet<string>) =>
  !task.trashedWith || (isWithdrawn(task) && !trashed.has(task.trashedWith));

/**
 * For asking several times about the same list: returns the tasks that went into
 * the trash with one of the items, directly or through another such task. They
 * are deleted with it.
 */
export function alongIndex<T extends Trashed>(trashed: T[]): (rootIds: string[]) => T[] {
  const byCause = new Map<string, T[]>();
  for (const task of trashed) {
    if (!task.trashedWith) continue;
    const group = byCause.get(task.trashedWith);
    if (group) group.push(task);
    else byCause.set(task.trashedWith, [task]);
  }
  return (rootIds) => collect(byCause, rootIds);
}

/** The same for a single question. */
export function takenAlong<T extends Trashed>(trashed: T[], rootIds: string[]): T[] {
  return alongIndex(trashed)(rootIds);
}

function collect<T extends Trashed>(byCause: Map<string, T[]>, rootIds: string[]): T[] {
  const seen = new Set(rootIds);
  const found: T[] = [];
  const causes = [...rootIds];
  // The array grows while it is read.
  for (const cause of causes) {
    for (const task of byCause.get(cause) ?? []) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      found.push(task);
      causes.push(task.id);
    }
  }
  return found;
}

/**
 * Stands for exactly these items as they are now. A different one, one more or
 * one less gives a different mark.
 */
export function markOf(items: { id: string; version: number }[]): string {
  const lines = items.map(({ id, version }) => `${id}:${version}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

// The present state of changed items, in the form of the audit log.
import { loadItems, type Reader } from "./records";
import { plain, returningTags, type ChangedItem, type Snapshot } from "./snapshot";

/** The items that exist, by ID, and the tags among those that an undo refers to. */
export async function statesOf(read: Reader, items: ChangedItem[]) {
  const current = new Map<string, Snapshot>();
  for (const kind of ["task", "project", "tag"] as const) {
    const ids = items.filter((item) => item.kind === kind).map((item) => item.id);
    for (const item of await loadItems(read, kind, [...new Set(ids)])) {
      current.set(item.id, plain(item));
    }
  }
  const wanted = [...new Set(items.flatMap(returningTags))];
  const tagIds = new Set((await loadItems(read, "tag", wanted)).map((tag) => tag.id));
  return { current, tagIds };
}

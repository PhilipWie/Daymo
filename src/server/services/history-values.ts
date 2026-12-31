// How values of the history are shown: names instead of IDs, long text cut short.
import { loadItems, type Reader } from "./records";

export const MAX_TEXT = 500;

/** A project, parent or tag. `name` is null if it no longer exists. */
export type Ref = { id: string; name: string | null };

export type Shown = { value: unknown; truncated?: true };

const references = { projectId: "project", parentId: "task", tagIds: "tag" } as const;
type ReferenceField = keyof typeof references;
const isReference = (field: string): field is ReferenceField => field in references;

function shorten(text: string): Shown {
  if (text.length <= MAX_TEXT) return { value: text };
  // Not through the middle of a character that takes two units.
  const cut = text.slice(0, MAX_TEXT).replace(/[\uD800-\uDBFF]$/, "");
  return { value: `${cut}…`, truncated: true };
}

/** Looks up the names once, for all values that will be shown. */
export async function shower(read: Reader, values: [field: string, value: unknown][]) {
  const wanted = { task: new Set<string>(), project: new Set<string>(), tag: new Set<string>() };
  for (const [field, value] of values) {
    if (!isReference(field) || value === null || value === undefined) continue;
    for (const id of [value].flat()) wanted[references[field]].add(id as string);
  }
  const names = new Map<string, string>();
  for (const task of await loadItems(read, "task", [...wanted.task])) {
    names.set(task.id, task.title);
  }
  for (const kind of ["project", "tag"] as const) {
    for (const item of await loadItems(read, kind, [...wanted[kind]])) {
      names.set(item.id, item.name);
    }
  }
  const ref = (id: string): Ref => {
    const name = names.get(id);
    return { id, name: name === undefined ? null : (shorten(name).value as string) };
  };

  return (field: string, value: unknown): Shown => {
    if (value === null || value === undefined) return { value: null };
    if (isReference(field)) {
      return { value: Array.isArray(value) ? value.map(ref) : ref(value as string) };
    }
    return typeof value === "string" ? shorten(value) : { value };
  };
}

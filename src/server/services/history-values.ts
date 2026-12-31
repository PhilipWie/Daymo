// How values of the history are shown: names instead of IDs, long text cut short.
import { kindNames, kindOf, type ItemKind } from "./kinds";
import { loadItems, type Reader } from "./records";
import { keyedFields, type Keyed } from "./snapshot";

export const MAX_TEXT = 500;

/** A project, parent or tag. `name` is null if it no longer exists. */
export type Ref = { id: string; name: string | null };

export type Shown = { value: unknown; truncated?: true };

function shorten(text: string): Shown {
  if (text.length <= MAX_TEXT) return { value: text };
  // Not through the middle of a character that takes two units.
  const cut = text.slice(0, MAX_TEXT).replace(/[\uD800-\uDBFF]$/, "");
  return { value: `${cut}…`, truncated: true };
}

/** Cuts the texts of the exceptions of an event. */
function shortenByKey(value: Keyed): Shown {
  let truncated = false;
  const cut = (text: unknown) => {
    if (typeof text !== "string") return text;
    const shown = shorten(text);
    truncated ||= !!shown.truncated;
    return shown.value;
  };
  const entries = Object.entries(value).map(([key, entry]) => [
    key,
    Object.fromEntries(
      Object.entries(entry as Keyed).map(([name, text]) => [name, cut(text)]),
    ),
  ]);
  return { value: Object.fromEntries(entries), ...(truncated ? { truncated: true as const } : {}) };
}

const referenceOf = (kind: ItemKind, field: string) => kindOf(kind).references?.[field];

/** Looks up the names once, for all values that will be shown. */
export async function shower(
  read: Reader,
  values: [kind: ItemKind, field: string, value: unknown][],
) {
  const wanted = new Map<ItemKind, Set<string>>(kindNames().map((kind) => [kind, new Set()]));
  for (const [kind, field, value] of values) {
    const target = referenceOf(kind, field);
    if (!target || value === null || value === undefined) continue;
    for (const id of [value].flat()) wanted.get(target)!.add(id as string);
  }
  const names = new Map<string, string>();
  for (const [kind, ids] of wanted) {
    const { titleField } = kindOf(kind);
    for (const item of await loadItems(read, kind, [...ids])) {
      names.set(item.id, (item as Record<string, unknown>)[titleField] as string);
    }
  }
  const ref = (id: string): Ref => {
    const name = names.get(id);
    return { id, name: name === undefined ? null : (shorten(name).value as string) };
  };

  return (kind: ItemKind, field: string, value: unknown): Shown => {
    if (value === null || value === undefined) return { value: null };
    if (referenceOf(kind, field)) {
      return { value: Array.isArray(value) ? value.map(ref) : ref(value as string) };
    }
    if (keyedFields.has(field)) return shortenByKey(value as Keyed);
    return typeof value === "string" ? shorten(value) : { value };
  };
}

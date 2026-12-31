// Every kind of item that the history, undo and the trash handle. A new kind is
// added to `auditedEntities` and described here.
//
// A kind comes before the kinds that it refers to: they are deleted for good in
// this order, and written by an undo in the reverse one.
import { eventKind } from "./event";
import type { ItemKind, KindDescription } from "./kind";
import { projectKind } from "./project";
import { tagKind } from "./tag";
import { taskKind } from "./task";

export type { ItemKind, KindDescription } from "./kind";

export const kinds = {
  task: taskKind,
  project: projectKind,
  tag: tagKind,
  event: eventKind,
} satisfies Record<ItemKind, KindDescription>;

// Read at each call, so that a test can add a kind.
export const kindNames = () => Object.keys(kinds) as ItemKind[];

/** The description without the particular types of the kind. */
export const kindOf = (kind: ItemKind): KindDescription => kinds[kind];

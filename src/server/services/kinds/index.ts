// Every kind of item that the history, undo and the trash handle. A new kind is
// added to `auditedEntities` and described here.
//
// A kind with a trash also needs its count in `countNames` of `../trash.ts`,
// which does not compile without it, and restoring: a service for it and its
// case in the route `app/api/trash`.
//
// A kind comes before the kinds that it refers to: they are deleted for good in
// this order, and written by an undo in the reverse one.
import { eventKind } from "./event";
import { focusSessionKind } from "./focus-session";
import type { ItemKind, KindDescription } from "./kind";
import { projectKind } from "./project";
import { tagKind } from "./tag";
import { taskKind } from "./task";
import { timeBlockKind } from "./time-block";

export type { ItemKind, KindDescription } from "./kind";

export const kinds = {
  focus_session: focusSessionKind,
  time_block: timeBlockKind,
  task: taskKind,
  project: projectKind,
  tag: tagKind,
  event: eventKind,
} satisfies Record<ItemKind, KindDescription>;

/** The kinds whose description has a trash. */
export type TrashKind = {
  [K in ItemKind]: (typeof kinds)[K] extends { trash: object } ? K : never;
}[ItemKind];

// Read at each call, so that a test can add a kind.
export const kindNames = () => Object.keys(kinds) as ItemKind[];

/** The description without the particular types of the kind. */
export const kindOf = (kind: ItemKind): KindDescription => kinds[kind];

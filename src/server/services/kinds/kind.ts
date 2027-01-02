// What a kind of item has to say about itself, so that the history, undo and the
// trash can handle it. Without database access.
import type { EventWhen } from "../../../lib/event-time";
import { getTableColumns, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import type { AuditAction, AuditedEntity } from "../../../lib/task-values";
import type { Author } from "../actor";
import type { Change } from "../change";
import type { Ordered } from "../position";
import type { Reader } from "../queries";
import { same, type ChangedItem, type Obstacle, type Snapshot } from "../snapshot";

export type ItemKind = AuditedEntity;

export type UndoRefusal =
  /** Older than the history is kept. */
  | "too_old"
  | Obstacle
  /** `undoneBy` is the change that undid it. */
  | "already_undone"
  /** Another tag has the name by now. */
  | "tag_name_taken"
  /** The tag to remove again is on other tasks by now. */
  | "tag_in_use"
  /** The project to go back to was deleted for good. */
  | "project_gone"
  | "project_in_trash"
  /** The project would go into the trash, but has tasks that this leaves there. */
  | "project_not_empty"
  | "parent_gone"
  | "parent_in_trash"
  | "parent_is_subtask"
  /** An open task cannot go back under a completed one. */
  | "parent_completed"
  | "project_differs_from_parent"
  /** The task has subtasks by now, so it cannot become a subtask or go into the trash. */
  | "has_subtasks"
  /** The task has open subtasks by now, so it cannot be completed. */
  | "open_subtask"
  /** The item that the task was in the trash with is not there any more. */
  | "trash_group_changed"
  | "due_time_without_date"
  | "recurrence_without_date"
  | "recurrence_on_subtask"
  /** Another task is the next occurrence by now. */
  | "occurrence_exists"
  /** The start or the end of the event changed since, so the two would not fit. */
  | "event_end_before_start"
  /** The rule or the start of the series changed since, so a changed date would not fit. */
  | "event_exception_without_occurrence"
  | "event_too_many_exceptions"
  /** A completion would come back for a date without an occurrence. */
  | "event_completion_without_occurrence"
  | "event_too_many_completions"
  | "event_series_too_long"
  /** A task that would go into the trash is planned by now. */
  | "task_planned"
  /** The changed dates of the event would have too much text. */
  | "event_too_much_text"
  /** Of a focus session, only removing it can be undone, and that undo. */
  | "session_not_undoable"
  /** The task of a time block is in the trash. */
  | "task_in_trash"
  /** The start or the end of the block changed since, so the two would not fit. */
  | "block_times_do_not_fit";

/** Ends the check of an undo, which then writes nothing. */
export class Refusal {
  constructor(readonly reason: UndoRefusal) {}
}
export const refuse = (reason: UndoRefusal): never => {
  throw new Refusal(reason);
};

/** The time of the undo, which only the database knows. */
export const NOW = "now";

/** What the undo will write to one item. */
export type Planned = {
  id: string;
  action: AuditAction;
  current: Snapshot;
  values: Snapshot;
  /** The item before the change that is undone. */
  before?: Snapshot;
  /** The undo takes the whole item away, see `isWholeItem`. */
  whole?: boolean;
  /** A new place in the order: a former one, or null for the end. */
  place?: string | null;
};

export type KindPlan = {
  updates: Map<string, Planned>;
  /** Deleted items, as they were. */
  returning: Snapshot[];
  /** Created items of a kind without a trash, which are deleted again. */
  removed: string[];
};

export type Plan = Record<ItemKind, KindPlan>;

/** The item as it will be. */
export const after = (item: Planned): Snapshot => ({ ...item.current, ...item.values });
export const changes = (item: Planned, name: string) =>
  name in item.values && !same(item.values[name], item.current[name]);
export const live = (item: Snapshot) => !item.deletedAt;

/** The values as the database takes them. A column that is gone is left out. */
export function columnValues(
  table: PgTable,
  item: Pick<Planned, "current" | "values">,
  now: SQL,
) {
  const columns = getTableColumns(table) as Record<string, { dataType: string }>;
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(item.values)) {
    const column = columns[name];
    if (!column) continue;
    // For an insert, `current` is empty and a null stays, not the default.
    if (name in item.current && same(value, item.current[name])) continue;
    if (column.dataType !== "date" || value === null) result[name] = value;
    else result[name] = value === NOW ? now : new Date(value as string);
  }
  return result;
}

/** An item in the trash. */
export type TrashedItem = {
  id: string;
  title: string;
  version: number;
  deletedAt: Date | null;
  /** The item that took it along into the trash. Null if the user put it there. */
  trashedWith: string | null;
  /** Of an occurrence, the one before it. */
  previousId: string | null;
  projectId?: string | null;
  parentId?: string | null;
  color?: string;
  /** A repeating event. */
  repeats?: boolean;
  /** Of an event, when it is. */
  when?: EventWhen;
};

export type KindDescription = {
  table: PgTable & { id: PgColumn };
  /** The items with these IDs in any order, including trashed ones. */
  load(read: Reader, ids: string[]): PromiseLike<{ id: string; version: number }[]>;
  titleField: string;
  /** Columns that follow from others, for an item as it is about to be written. */
  derive?(item: Snapshot): Record<string, unknown>;
  /** The fields that hold IDs of items, and of which kind. */
  references?: Record<string, ItemKind>;
  history?: {
    /** Fields that are not shown as differences, besides position and deletedAt. */
    hidden?: string[];
    /** What a new item has if nothing was chosen. */
    defaults?: Record<string, unknown>;
    /** Fields that others say already on a new or deleted item. */
    hiddenWhenNew?: string[];
    /** The items of a change are listed by rising rank of their kind, 0 if unset. */
    listRank?: number;
    /** The project whose task list shows the item, null for the Inbox. */
    taskList?(item: Snapshot): string | null;
  };
  /** For a kind that the user orders. */
  list?: {
    table: Ordered;
    /** The fields that say which list an item is in. */
    fields: string[];
    of(item: Snapshot): SQL | undefined;
  };
  /**
   * For a kind whose items are part of another: they are deleted for good with
   * the item that their `field` names, and their history loses its content too,
   * also that of those which were removed before.
   */
  owner?: { kind: ItemKind; field: string; column: PgColumn };
  /**
   * For a kind whose items stay when the item that their `field` names is deleted
   * for good: the field is cleared, also in their history.
   */
  detached?: { kind: ItemKind; field: string; column: PgColumn };
  /** Rows that go before the items when they are deleted for good. */
  links?: { table: PgTable; column: PgColumn }[];
  undo?: {
    /**
     * What taking back a creation writes, for a kind with a trash. Without it,
     * the item only goes into the trash.
     */
    creation?(rows: ChangedItem[]): (current: Snapshot) => Snapshot;
    /** Refuses what the services would not allow. */
    check?(read: Reader, plan: Plan, by: Author): Promise<void>;
    /** Writes the planned values, instead of one item after the other. */
    apply?(change: Change, updates: KindPlan["updates"]): Promise<void>;
    /** Takes back a creation, for a kind without a trash, instead of `Change.remove`. */
    remove?(change: Change, id: string): Promise<void>;
  };
  trash?: {
    read(read: Reader): Promise<TrashedItem[]>;
    /** Unlinks what stays from what is about to be deleted for good. */
    detach?(change: Change, going: Record<ItemKind, string[]>): Promise<void>;
  };
};

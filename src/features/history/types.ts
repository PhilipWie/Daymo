// What the history sends to the browser and gets back. What undoing needs of it
// is shared, see `@/components/changes/types`. Imported by server and client code.
import type { UndoAnswer } from "@/components/changes/types";
import type { Snapshot } from "@/features/tasks/types";

export type {
  ConflictView,
  EntryView,
  FieldView,
  HistorySnapshot,
  ItemView,
  UndoRequest,
  UndoView,
} from "@/components/changes/types";

export const pageSize = 30;
export const maxPages = 100;

/** Anything else than a number of pages means the first one. */
export function parsePages(value: unknown): number {
  const pages = Number(value);
  return Number.isInteger(pages) && pages > 1 ? Math.min(pages, maxPages) : 1;
}

/** What the server answers to an undo, with what it looks like afterwards. */
export type UndoReply = UndoAnswer & { tasks?: Snapshot };

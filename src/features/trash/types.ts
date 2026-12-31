// What the trash sends to the browser and gets back. Imported by server and
// client code.
import type { Snapshot } from "@/features/tasks/types";
import type { NextOccurrence } from "@/server/services/occurrences";
import type { TrashEntry, TrashRoot } from "@/server/services/trash";

export type { TrashRoot };

export type TrashEntryView = Omit<TrashEntry, "deletedAt" | "when"> & {
  /** ISO 8601. */
  deletedAt: string;
  /** The same for the user, in their language and time zone. */
  deletedLabel: string;
  /** When an event is, in the same way. Null for others. */
  whenLabel: string | null;
};

export const pageSize = 50;
export const maxPages = 200;

/** Anything else than a number of pages means the first one. */
export function parsePages(value: unknown): number {
  const pages = Number(value);
  return Number.isInteger(pages) && pages > 1 ? Math.min(pages, maxPages) : 1;
}

/** The newest `pages` of the trash as the server had them at `readAt`. */
export type TrashSnapshot = {
  readAt: number;
  pages: number;
  entries: TrashEntryView[];
  hasMore: boolean;
  total: { projects: number; tasks: number; events: number };
  /** Stands for the whole trash. */
  mark: string;
  /** Every entry, also those of pages that are not loaded. */
  all: TrashRoot[];
};

export type Kind = TrashEntryView["kind"];

export type TrashRequest =
  | { type: "restore"; kind: Kind; id: string; version: number }
  | { type: "delete"; kind: Kind; id: string; mark: string }
  | { type: "empty"; mark: string };

export type RestoreResult =
  /** Where a task is now. Both are null for a project, an event and the Inbox. */
  | {
      status: "restored";
      /** What an undo takes back. */
      changeId: string;
      projectId: string | null;
      parentId: string | null;
      /** The restored subtask reopened its parent, which took this back or kept it. */
      nextOccurrence?: NextOccurrence;
    }
  | { status: "already" }
  | { status: "changed" }
  | { status: "gone" }
  | { status: "rejected" };

export type DeleteResult =
  | { status: "deleted" }
  /** The trash is not what the user saw, so nothing was deleted. */
  | { status: "changed" }
  | { status: "not_in_trash" }
  | { status: "gone" }
  | { status: "rejected" };

/** What the server answers to a change, with what it looks like afterwards. */
export type TrashReply = {
  result: RestoreResult | DeleteResult;
  snapshot?: TrashSnapshot;
  tasks?: Snapshot;
};

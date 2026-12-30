// What the trash sends to the browser and gets back. Imported by server and
// client code.
import type { TrashEntry } from "@/server/services/trash";

export type TrashEntryView = Omit<TrashEntry, "deletedAt"> & {
  /** ISO 8601. */
  deletedAt: string;
  /** The same for the user, in their language and time zone. */
  deletedLabel: string;
};

export type RestoreResult =
  /** Where a task is now. Both are null for a project and for the Inbox. */
  | { status: "restored"; projectId: string | null; parentId: string | null }
  | { status: "already" }
  | { status: "changed" }
  | { status: "gone" }
  | { status: "rejected" }
  | { status: "signed_out" };

export type DeleteResult =
  | { status: "deleted" }
  /** The trash is not what the user saw, so nothing was deleted. */
  | { status: "changed" }
  | { status: "restored" }
  | { status: "gone" }
  | { status: "rejected" }
  | { status: "signed_out" };

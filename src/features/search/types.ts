// What the search view sends to the browser and gets back. Imported by server
// and client code.
import type { Snapshot, TaskView } from "@/features/tasks/types";
import type { TaskHit, TaskRecheck, TaskSearchPage } from "@/server/services/task-search";

export type { TaskHit };

export const searchPath = "/tasks/search";

/** `query` is the search as in the address. */
export type SearchRequest =
  | { type: "search"; query: string; offset: number }
  /** Tasks on screen after a change. */
  | { type: "recheck"; query: string; ids: string[] }
  /** All of one task, for the dialog. */
  | { type: "task"; id: string };

/** Projects and tags of the address that no longer exist, and were not used. */
export type Dropped = { projects: number; tags: number };

/** `snapshot` has the projects and tags as they are now. */
export type SearchReply = Pick<TaskSearchPage, "items" | "total" | "nextOffset"> & {
  dropped: Dropped;
  snapshot: Snapshot;
};
export type RecheckReply = TaskRecheck & { snapshot: Snapshot };
/** `task` is `null` if it no longer exists. The snapshot has its list. */
export type OpenReply = { task: TaskView | null; snapshot: Snapshot };

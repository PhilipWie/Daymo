// What the search view sends to the browser and gets back. Imported by server
// and client code.
import type { Snapshot, TaskView } from "@/features/tasks/types";
import type {
  Dropped,
  TaskHit,
  TaskRecheck,
  TaskSearchPage,
} from "@/server/services/task-search";

export type { TaskHit };

export const searchPath = "/tasks/search";

/** `query` is the search as in the address. */
export type SearchRequest =
  /** `shown` are the tasks on screen, which a further page leaves out. */
  | { type: "search"; query: string; shown: string[] }
  /** Tasks on screen after a change. */
  | { type: "recheck"; query: string; ids: string[] }
  /** All of one task, for the dialog. */
  | { type: "task"; id: string };

export type { Dropped };

/** `snapshot` has the projects and tags as they are now. */
export type SearchReply = Pick<TaskSearchPage, "items" | "total" | "nextOffset" | "dropped"> & {
  snapshot: Snapshot;
};
export type RecheckReply = TaskRecheck & { snapshot: Snapshot };
/** `task` is `null` if it no longer exists. The snapshot has its list. */
export type OpenReply = { task: TaskView | null; snapshot: Snapshot };

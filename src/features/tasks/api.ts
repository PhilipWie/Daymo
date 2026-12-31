// The requests of the browser to `/api/tasks`. They never throw.
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { ListKey, Snapshot, TaskReply, TaskResult } from "./types";

export type { Failure };
export type Outcome = TaskResult | Failure;
export type Answer = { outcome: Outcome; snapshot?: Snapshot };

export type TaskRequest =
  | { type: "create" | "project-create" | "tag-create"; input: unknown }
  | {
      type:
        | "update"
        | "move"
        | "trash"
        | "complete"
        | "reopen"
        | "postpone"
        | "project-update"
        | "project-move"
        | "project-trash"
        | "tag-rename"
        | "tag-delete";
      id: string;
      input: unknown;
    }
  | { type: "project-archive" | "project-unarchive"; id: string };

/**
 * The answer brings the lists with the keys in `lists`. `cancel` ends a request
 * that was given up, so that it does not arrive later.
 */
export async function sendChange(
  change: TaskRequest,
  lists: ListKey[],
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<TaskReply>("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, lists }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  return "status" in reply
    ? { outcome: reply }
    : { outcome: reply.result, snapshot: reply.snapshot };
}

export function loadSnapshot(lists: ListKey[], timeout: number): Promise<Snapshot | Failure> {
  const query = lists.map((key) => `list=${encodeURIComponent(key)}`).join("&");
  const init = { cache: "no-store" as const, signal: endingAfter(timeout) };
  return request<Snapshot>(`/api/tasks?${query}`, init);
}

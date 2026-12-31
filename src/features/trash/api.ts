// The requests of the browser to `/api/trash`. They never throw.
import type { ListKey } from "@/features/tasks/types";
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { DeleteResult, RestoreResult, TrashReply, TrashRequest, TrashSnapshot } from "./types";

/** `dropped` is a deletion that was not sent, as the user has restored since. */
export type Outcome = RestoreResult | DeleteResult | Failure | { status: "dropped" };
export type Answer = Omit<TrashReply, "result"> & { outcome: Outcome };

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendTrashChange(
  change: TrashRequest,
  pages: number,
  /** The task lists to get back with the answer. */
  lists: ListKey[],
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<TrashReply>("/api/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, pages, lists }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  if ("status" in reply) return { outcome: reply };
  const { result, snapshot, tasks } = reply;
  return { outcome: result, snapshot, tasks };
}

export function loadTrash(pages: number, timeout: number): Promise<TrashSnapshot | Failure> {
  const init = { cache: "no-store" as const, signal: endingAfter(timeout) };
  return request<TrashSnapshot>(`/api/trash?pages=${pages}`, init);
}

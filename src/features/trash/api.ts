// The requests of the browser to `/api/trash`. They never throw.
import { ABORT_AFTER, request, type Failure } from "@/lib/request";

import type { DeleteResult, RestoreResult, TrashReply, TrashRequest, TrashSnapshot } from "./types";

export type Outcome = RestoreResult | DeleteResult | Failure;
export type Answer = Omit<TrashReply, "result"> & { outcome: Outcome };

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendTrashChange(
  change: TrashRequest,
  pages: number,
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<TrashReply>("/api/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, pages }),
    signal: AbortSignal.any([cancel, AbortSignal.timeout(ABORT_AFTER)]),
  });
  if ("status" in reply) return { outcome: reply };
  const { result, snapshot, tasks } = reply;
  return { outcome: result, snapshot, tasks };
}

export function loadTrash(pages: number, timeout: number): Promise<TrashSnapshot | Failure> {
  const init = { cache: "no-store" as const, signal: AbortSignal.timeout(timeout) };
  return request<TrashSnapshot>(`/api/trash?pages=${pages}`, init);
}

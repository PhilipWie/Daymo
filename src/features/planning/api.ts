// The requests of the browser to `/api/blocks`. They never throw.
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { BlockParts, BlockReply, BlockRequest, BlockResult, BlockTaskReply } from "./types";

export type Outcome = BlockResult | Failure;
export type Answer = { outcome: Outcome; parts?: BlockParts };

/** `asked` says what to send back with the answer. */
export async function sendBlock(
  change: BlockRequest,
  asked: object,
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<BlockReply>("/api/blocks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, ...asked }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  if ("status" in reply) return { outcome: reply };
  const { result, ...parts } = reply;
  return { outcome: result, parts };
}

export function loadBlockTask(
  taskId: string,
): Promise<BlockTaskReply | Failure | { status: "not_found" }> {
  const init = { cache: "no-store" as const, signal: endingAfter(ABORT_AFTER) };
  return request<BlockTaskReply | { status: "not_found" }>(`/api/blocks?${new URLSearchParams({ taskId })}`, init);
}

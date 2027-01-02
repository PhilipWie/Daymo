// The requests of the browser to `/api/blocks`. They never throw.
import { ABORT_AFTER, endingAfter, post, request, type Failure } from "@/lib/request";

import type { BlockParts, BlockReply, BlockRequest, BlockResult, BlockTaskReply } from "./types";

export type Outcome = BlockResult | Failure;
export type Answer = { outcome: Outcome; parts?: BlockParts };

/** `asked` says what to send back with the answer. */
export async function sendBlock(
  change: BlockRequest,
  asked: object,
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await post<BlockReply>("/api/blocks", { ...change, ...asked }, cancel);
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

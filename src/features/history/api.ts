// The requests of the browser to `/api/history`. They never throw.
import type { ListKey } from "@/features/tasks/types";
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { HistorySnapshot, UndoReply, UndoRequest, UndoView } from "./types";

export type Outcome = UndoView | Failure;
export type Answer = Omit<UndoReply, "result"> & { outcome: Outcome };

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendUndo(
  change: UndoRequest,
  pages: number,
  /** The task lists to get back with the answer. */
  lists: ListKey[],
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<UndoReply>("/api/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, pages, lists }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  if ("status" in reply) return { outcome: reply };
  const { result, history, tasks } = reply;
  return { outcome: result, history, tasks };
}

export function loadHistory(pages: number, timeout: number): Promise<HistorySnapshot | Failure> {
  const init = { cache: "no-store" as const, signal: endingAfter(timeout) };
  return request<HistorySnapshot>(`/api/history?pages=${pages}`, init);
}

// The request of the browser to undo a change. It never throws.
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { HistorySnapshot, UndoAnswer, UndoRequest, UndoView } from "./types";

export type Outcome = UndoView | Failure;
export type Answer = {
  outcome: Outcome;
  history?: HistorySnapshot;
  /** What the participants get back, by their names. */
  parts?: Record<string, unknown>;
};

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendUndo(
  change: UndoRequest,
  pages: number,
  /** What the participants ask for, to get their parts back with the answer. */
  asked: object,
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<UndoAnswer & Record<string, unknown>>("/api/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, pages, ...asked }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  if ("status" in reply) return { outcome: reply as Failure };
  const { result, history, ...parts } = reply;
  return { outcome: result, history, parts };
}

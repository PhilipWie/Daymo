// The requests of the browser to `/api/tasks`. They never throw.
import { ABORT_AFTER, request, type Failure } from "@/lib/request";

import type { Snapshot, TaskReply, TaskResult } from "./types";

export type { Failure };
export type Outcome = TaskResult | Failure;
export type Answer = { outcome: Outcome; snapshot?: Snapshot };

export type TaskRequest =
  | { type: "create"; input: unknown }
  | { type: "update" | "trash" | "complete" | "reopen"; id: string; input: unknown };

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendChange(change: TaskRequest, cancel: AbortSignal): Promise<Answer> {
  const reply = await request<TaskReply>("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
    signal: AbortSignal.any([cancel, AbortSignal.timeout(ABORT_AFTER)]),
  });
  return "status" in reply
    ? { outcome: reply }
    : { outcome: reply.result, snapshot: reply.snapshot };
}

export function loadSnapshot(timeout: number): Promise<Snapshot | Failure> {
  const init = { cache: "no-store" as const, signal: AbortSignal.timeout(timeout) };
  return request<Snapshot>("/api/tasks", init);
}

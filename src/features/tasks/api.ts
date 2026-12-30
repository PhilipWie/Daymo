// The requests of the browser to `/api/tasks`. They never throw.
import type { Snapshot, TaskReply, TaskResult } from "./types";

/** No usable answer. Except after `signed_out`, the change may have been made. */
export type Failure = { status: "offline" | "timeout" | "server_error" | "signed_out" };
export type Outcome = TaskResult | Failure;
export type Answer = { outcome: Outcome; snapshot?: Snapshot };

export type TaskRequest =
  | { type: "create"; input: unknown }
  | { type: "update" | "trash" | "complete" | "reopen"; id: string; input: unknown };

/**
 * A late answer is still wanted, so the queue stops waiting long before this ends
 * the request. It only frees the connection.
 */
const ABORT_AFTER = 120_000;

async function request<T>(init: RequestInit): Promise<T | Failure> {
  try {
    const response = await fetch("/api/tasks", { ...init, redirect: "manual" });
    if (response.status === 401) return { status: "signed_out" };
    if (!response.ok) return { status: "server_error" };
    return (await response.json()) as T;
  } catch (error) {
    // Reading the answer can fail too, for example as not JSON.
    return { status: error instanceof SyntaxError ? "server_error" : "offline" };
  }
}

/**
 * A signal that ends after `timeout`, or with `cancel`. Built by hand, as
 * `AbortSignal.timeout` and `any` are missing in older browsers.
 */
function endingAfter(timeout: number, cancel?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const end = () => controller.abort();
  setTimeout(end, timeout);
  if (cancel?.aborted) end();
  cancel?.addEventListener("abort", end);
  return controller.signal;
}

/** `cancel` ends a request that was given up, so that it does not arrive later. */
export async function sendChange(change: TaskRequest, cancel: AbortSignal): Promise<Answer> {
  const reply = await request<TaskReply>({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  return "status" in reply
    ? { outcome: reply }
    : { outcome: reply.result, snapshot: reply.snapshot };
}

export function loadSnapshot(timeout: number): Promise<Snapshot | Failure> {
  return request<Snapshot>({ cache: "no-store", signal: endingAfter(timeout) });
}

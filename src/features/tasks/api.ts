// The requests of the browser to `/api/tasks`. They never throw.
import type { ListKey, Snapshot, TaskReply, TaskResult } from "./types";

/** No usable answer. Except after `signed_out`, the change may have been made. */
export type Failure = { status: "offline" | "timeout" | "server_error" | "signed_out" };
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
 * A late answer is still wanted, so the queue stops waiting long before this ends
 * the request. It only frees the connection.
 */
const ABORT_AFTER = 120_000;

async function request<T>(url: string, init: RequestInit): Promise<T | Failure> {
  try {
    const response = await fetch(url, { ...init, redirect: "manual" });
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
  return request<Snapshot>(`/api/tasks?${query}`, {
    cache: "no-store",
    signal: endingAfter(timeout),
  });
}

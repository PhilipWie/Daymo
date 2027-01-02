// The requests of the browser to a route of this app, and what to do with their
// answers. Nothing here throws.

/** No usable answer. Except after `signed_out`, a change may have been made. */
export type Failure = { status: "offline" | "timeout" | "server_error" | "signed_out" };

/**
 * A late answer is still wanted, so the queue stops waiting long before this ends
 * the request. It only frees the connection.
 */
export const ABORT_AFTER = 120_000;

/**
 * A signal that ends after `timeout`, or with `cancel`. Built by hand, as
 * `AbortSignal.timeout` and `any` are missing in older browsers.
 */
export function endingAfter(timeout: number, cancel?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const end = () => controller.abort();
  setTimeout(end, timeout);
  if (cancel?.aborted) end();
  cancel?.addEventListener("abort", end);
  return controller.signal;
}

/** Sent as a POST, but changing nothing that the tasks or the calendar show. */
const changeNothing = ["/api/calendar/zoom", "/api/focus", "/api/tasks/search"];

let over = false;
/** An answer said that the session has ended, and no one has signed in since. */
export const sessionOver = () => over;
/** At the login, and when a page arrives that the server rendered. */
export const sessionResumed = () => void (over = false);

const writes = new Set<() => void>();

/**
 * Hears after each request that may have changed something, before its answer is
 * taken. What was read before can be out of date then. Returns how to stop.
 */
export function watchWrites(listener: () => void) {
  writes.add(listener);
  return () => void writes.delete(listener);
}

/** For a write that did not go through `request`. */
export function wrote() {
  for (const listener of writes) listener();
}

export async function request<T>(url: string, init: RequestInit): Promise<T | Failure> {
  // Nobody is signed in there, so nothing is sent.
  if (globalThis.location?.pathname === "/login") return { status: "signed_out" };
  try {
    const response = await fetch(url, { ...init, redirect: "manual" });
    if (response.status === 401) {
      over = true;
      return { status: "signed_out" };
    }
    if (!response.ok) return { status: "server_error" };
    const answer = (await response.json()) as T;
    over = false;
    return answer;
  } catch (error) {
    // Reading the answer can fail too, for example as not JSON.
    return { status: error instanceof SyntaxError ? "server_error" : "offline" };
  } finally {
    // Also without an answer, as the change may have been made.
    if (init.method && init.method !== "GET" && !changeNothing.includes(url)) {
      wrote();
    }
  }
}

/** Sends a change as JSON. The request ends after `ABORT_AFTER`, or with `cancel`. */
export const post = <T>(url: string, body: unknown, cancel?: AbortSignal) =>
  request<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: endingAfter(ABORT_AFTER, cancel),
  });

/** The change may have been made, although there is no answer that says so. */
export const isUnknown = ({ status }: { status: string }) =>
  status === "offline" || status === "timeout" || status === "server_error";

/**
 * Of two states that the server sent, the one to keep. `readAt` is when the
 * server read it, so a newer one replaces an older one.
 */
export const newer = <T extends { readAt: number }>(current: T | null, next: T | undefined) =>
  next && (!current || next.readAt >= current.readAt) ? next : current;

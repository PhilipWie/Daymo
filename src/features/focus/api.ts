// The requests of the browser to `/api/focus`. They never throw.
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import type { FocusReply, FocusStateView, ListedSessionView } from "@/lib/focus";
import type { FocusPeriod, FocusStatsView } from "@/lib/focus-stats";
import { endingAfter, request, type Failure } from "@/lib/request";

export type FocusRead = { state: FocusStateView; day?: ListedSessionView[] };

/** Gives up after a while, which `request` cannot tell from a lost connection. */
async function ask<T>(url: string, init: RequestInit): Promise<T | Failure> {
  const signal = endingAfter(SEND_TIMEOUT);
  const reply = await request<T>(url, { ...init, signal });
  return signal.aborted && typeof reply === "object" && reply && "status" in reply
    ? { status: "timeout" }
    : reply;
}

export const loadFocus = (date: string) =>
  ask<FocusRead>(`/api/focus?${new URLSearchParams({ date })}`, { cache: "no-store" });

export const loadStats = (period: FocusPeriod) =>
  ask<FocusRead & { stats: FocusStatsView }>(`/api/focus?${new URLSearchParams({ period })}`, {
    cache: "no-store",
  });

/** The finished focus seconds of one task, with those of its subtasks. */
export const loadTotal = (taskId: string) =>
  ask<FocusRead & { total: number }>(`/api/focus?${new URLSearchParams({ total: taskId })}`, {
    cache: "no-store",
  });

export const sendFocus = (body: object) =>
  ask<FocusReply>("/api/focus", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

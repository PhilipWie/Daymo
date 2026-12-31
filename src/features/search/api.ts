// The requests of the browser to `/api/tasks/search`. They never throw.
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { endingAfter, request, type Failure } from "@/lib/request";

import type { OpenReply, RecheckReply, SearchReply, SearchRequest } from "./types";

type Replies = { search: SearchReply; recheck: RecheckReply; task: OpenReply };

/** Gives up after a while, and with `cancel` when nobody waits anymore. */
export function ask<T extends SearchRequest>(
  body: T,
  cancel?: AbortSignal,
): Promise<Replies[T["type"]] | Failure> {
  const signal = endingAfter(SEND_TIMEOUT, cancel);
  return request<Replies[T["type"]]>("/api/tasks/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).then((reply) =>
    // Given up on time, which `request` cannot tell from a lost connection.
    signal.aborted && !cancel?.aborted && "status" in reply ? { status: "timeout" } : reply,
  );
}

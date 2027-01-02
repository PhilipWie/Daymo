// The requests of the browser to `/api/calendar`. They never throw.
import type { PlainDate } from "@/lib/format";
import { ABORT_AFTER, endingAfter, request, type Failure } from "@/lib/request";

import type { CalendarSnapshot, EventInput, EventReply, EventResult } from "./types";

export type Outcome = EventResult | Failure;
export type Answer = { outcome: Outcome; snapshot?: CalendarSnapshot };

export type EventRequest =
  | { type: "create"; input: EventInput & { id: string } }
  | { type: "update"; id: string; input: EventInput & { expectedVersion: number } }
  | { type: "trash"; id: string; input: { expectedVersion: number } }
  | { type: "complete" | "reopen"; id: string; input: { expectedVersion: number } }
  | {
      type: "completeOccurrence" | "reopenOccurrence";
      id: string;
      date: PlainDate;
      input: { expectedVersion: number };
    }
  | {
      type: "updateOccurrence";
      id: string;
      date: PlainDate;
      input: EventInput & { expectedVersion: number };
    }
  | {
      type: "cancelOccurrence" | "resetOccurrence";
      id: string;
      date: PlainDate;
      input: { expectedVersion: number };
    };

export type Range = { from: PlainDate; to: PlainDate };

export function loadCalendar(
  from: PlainDate,
  to: PlainDate,
  timeout: number,
): Promise<CalendarSnapshot | Failure> {
  const query = new URLSearchParams({ from, to });
  const init = { cache: "no-store" as const, signal: endingAfter(timeout) };
  return request<CalendarSnapshot>(`/api/calendar?${query}`, init);
}

/**
 * The answer brings the calendar of `range`. `cancel` ends a request that was
 * given up, so that it does not arrive later.
 */
export async function sendChange(
  change: EventRequest,
  { from, to }: Range,
  cancel: AbortSignal,
): Promise<Answer> {
  const reply = await request<EventReply>("/api/calendar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...change, range: { from, to } }),
    signal: endingAfter(ABORT_AFTER, cancel),
  });
  return "status" in reply
    ? { outcome: reply }
    : { outcome: reply.result, snapshot: reply.snapshot };
}

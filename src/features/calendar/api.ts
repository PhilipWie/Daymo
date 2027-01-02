// The request of the browser to `/api/calendar`. It never throws.
import type { PlainDate } from "@/lib/format";
import { endingAfter, request, type Failure } from "@/lib/request";

import type { CalendarSnapshot } from "./types";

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

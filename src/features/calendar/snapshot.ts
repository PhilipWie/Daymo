// The calendar as the browser gets it, only on the server.
import { defaultTimeZone, parseTimeZone } from "@/lib/time-zone";
import { listCalendar, type ListedEvent } from "@/server/services/events";
import { listDueTasks } from "@/server/services/tasks";
import { readTimeZone } from "@/server/services/user-settings";

import { toEventView, type CalendarSnapshot, type EventView } from "./types";

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`The calendar could not be read: ${result.status}`);
  return (result as { value: T }).value;
}

export function listedView(event: ListedEvent): EventView {
  const { occurrenceDate, changed } = event;
  // The rule belongs to the series, not to each occurrence.
  const own = occurrenceDate ? { recurrenceRule: null } : {};
  return { ...toEventView({ ...event, ...own }), occurrenceDate, changed };
}

/** The events and due tasks from `from` to `to`, both included, at most 100 days. */
export async function readCalendarSnapshot({
  from,
  to,
}: {
  from: string;
  to: string;
}): Promise<CalendarSnapshot> {
  // Taken before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  // A stored name that this runtime does not know must not fail the read.
  const timeZone = parseTimeZone(await readTimeZone("ui")) ?? defaultTimeZone;
  const found = await listCalendar("ui", { from, to, timeZone });
  // Too many must not break the page, which then says so.
  const tooMany = found.status === "invalid" && found.reason === "too_many_entries";
  const { events, series } = tooMany ? { events: [], series: [] } : value(found);
  const tasks = value(await listDueTasks("ui", { from, to }));
  return {
    readAt,
    from,
    to,
    timeZone,
    events: events.map(listedView),
    series: Object.fromEntries(series.map((event) => [event.id, toEventView(event)])),
    ...(tooMany && { tooMany }),
    tasks,
  };
}

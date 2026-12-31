// The calendar as the browser gets it, only on the server.
import { defaultTimeZone, parseTimeZone } from "@/lib/time-zone";
import { listEvents } from "@/server/services/events";
import { listDueTasks } from "@/server/services/tasks";
import { readTimeZone } from "@/server/services/user-settings";

import { toEventView, type CalendarSnapshot } from "./types";

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`The calendar could not be read: ${result.status}`);
  return (result as { value: T }).value;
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
  const events = value(await listEvents("ui", { from, to, timeZone }));
  const tasks = value(await listDueTasks("ui", { from, to }));
  // Occurrences of a series share its ID, and the dialog would change the whole
  // series. They are left out until the calendar knows them (#66).
  const single = events.filter((event) => event.occurrenceDate === null);
  return { readAt, from, to, timeZone, events: single.map(toEventView), tasks };
}

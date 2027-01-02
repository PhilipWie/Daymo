// The calendar as the browser gets it, only on the server.
import { toBlockView } from "@/features/planning/types";
import { defaultTimeZone, parseTimeZone } from "@/lib/time-zone";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listCalendar, type ListedEvent } from "@/server/services/events";
import { listDueTasks } from "@/server/services/tasks";
import { listBlocks, listUnplanned, nextBlockEnd } from "@/server/services/time-blocks";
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
export async function readCalendarSnapshot(
  session: Session,
  { from, to }: { from: string; to: string },
): Promise<CalendarSnapshot> {
  const by = authorOf(session);
  // Taken before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  // One time for what is not planned and for when that changes.
  const now = new Date(readAt);
  // A stored name that this runtime does not know must not fail the read.
  const timeZone = parseTimeZone(await readTimeZone(by)) ?? defaultTimeZone;
  const found = await listCalendar(by, { from, to, timeZone });
  // Too many must not break the page, which then says so.
  const isTooMany = (result: { status: string; reason?: string }) =>
    result.status === "invalid" && result.reason === "too_many_entries";
  const planned = await listBlocks(by, { from, to, timeZone });
  // With the completed ones, which the calendar shows crossed out.
  const due = await listDueTasks(by, { from, to }, undefined, { completed: true });
  const tooMany = isTooMany(found) || isTooMany(planned) || isTooMany(due);
  const { events, series } = tooMany ? { events: [], series: [] } : value(found);
  const blocks = tooMany ? [] : value(planned);
  const tasks = tooMany ? [] : value(due);
  const unplanned = value(await listUnplanned(by, { now }));
  const changesAt = value(await nextBlockEnd(by, { now }));
  return {
    readAt,
    from,
    to,
    timeZone,
    events: events.map(listedView),
    series: Object.fromEntries(series.map((event) => [event.id, toEventView(event)])),
    ...(tooMany && { tooMany }),
    tasks,
    blocks: blocks.map(toBlockView),
    unplanned,
    ...(changesAt && { changesAt: changesAt.toISOString() }),
  };
}

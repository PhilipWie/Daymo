// The calendar as the browser gets it, only on the server.
import { defaultTimeZone, parseTimeZone } from "@/lib/time-zone";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listCalendarTasks, listUnplanned } from "@/server/services/calendar";
import { readTimeZone } from "@/server/services/user-settings";

import type { CalendarSnapshot } from "./types";

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`The calendar could not be read: ${result.status}`);
  return (result as { value: T }).value;
}

/** The tasks from `from` to `to`, both included, at most 100 days. */
export async function readCalendarSnapshot(
  session: Session,
  { from, to }: { from: string; to: string },
): Promise<CalendarSnapshot> {
  const by = authorOf(session);
  // Taken before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  // A stored name that this runtime does not know must not fail the read.
  const timeZone = parseTimeZone(await readTimeZone(by)) ?? defaultTimeZone;
  const found = await listCalendarTasks(by, { from, to });
  // Too many must not break the page, which then says so.
  const tooMany = found.status === "invalid" && found.reason === "too_many_entries";
  return {
    readAt,
    from,
    to,
    timeZone,
    tasks: tooMany ? [] : value(found),
    ...(tooMany && { tooMany }),
    unplanned: value(await listUnplanned(by)),
  };
}

// Events.
import { isNotNull } from "drizzle-orm";

import { events } from "../../db/schema";

import { isAnyOf, type Reader } from "../queries";
import type { Snapshot } from "../snapshot";

import { after, refuse, type KindDescription, type Plan, type TrashedItem } from "./kind";

/** Whether exactly one of the two forms is filled, and the end is not before the start. */
function fits(event: Snapshot): boolean {
  const timed = [event.startsAt, event.endsAt, event.timezone];
  const days = [event.startDate, event.endDate];
  const [filled, empty] = event.allDay ? [days, timed] : [timed, days];
  if (!filled.every(Boolean) || empty.some(Boolean)) return false;
  return event.allDay
    ? (event.endDate as string) >= (event.startDate as string)
    : Date.parse(event.endsAt as string) >= Date.parse(event.startsAt as string);
}

// A field that another change wrote later stays, and may not fit what comes back.
async function check(_: Reader, plan: Plan) {
  for (const event of plan.event.updates.values()) {
    if (!fits(after(event))) refuse("event_end_before_start");
  }
}

async function readTrashed(read: Reader): Promise<TrashedItem[]> {
  const rows = await read
    .select({
      id: events.id,
      title: events.title,
      version: events.version,
      deletedAt: events.deletedAt,
      allDay: events.allDay,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      startDate: events.startDate,
      endDate: events.endDate,
    })
    .from(events)
    .where(isNotNull(events.deletedAt));
  // Nothing takes an event along.
  return rows.map(({ allDay, startsAt, endsAt, startDate, endDate, ...row }) => ({
    ...row,
    trashedWith: null,
    previousId: null,
    // The database makes sure that the fields of the form are filled.
    when: allDay
      ? { allDay, startDate: startDate!, endDate: endDate! }
      : { allDay, startsAt: startsAt!, endsAt: endsAt! },
  }));
}

export const eventKind = {
  table: events,
  load: (read: Reader, ids: string[]) =>
    read.select().from(events).where(isAnyOf(events.id, ids)),
  titleField: "title",
  history: {
    hidden: ["calendarId", "externalId", "externalEtag"],
    defaults: { allDay: false },
  },
  undo: { check },
  trash: { read: readTrashed },
} satisfies KindDescription;

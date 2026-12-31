// Events.
import { and, asc, eq, gt, gte, lt, lte, or } from "drizzle-orm";

import { instantOf } from "../../lib/due-date";
import { createEventSchema, listEventsSchema, updateEventSchema } from "../../lib/event-input";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { itemIdSchema, versionSchema } from "../../lib/task-input";
import { localTimeAt } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { calendars, events } from "../db/schema";

import { changeItem, runChange, type Author, type Change } from "./change";
import { withoutQueryDetails } from "./query-error";
import { idOfAnotherKind, loadItem, notTrashed, type CalendarEvent, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type Invalid,
  type ReadResult,
  type WriteResult,
} from "./results";
import { readTimeZone } from "./user-settings";

type Given = {
  start?: string;
  end?: string;
  timeZone?: string;
  startDate?: string;
  endDate?: string;
};
type Times = Pick<
  CalendarEvent,
  "allDay" | "startsAt" | "endsAt" | "timezone" | "startDate" | "endDate"
>;

/**
 * The times of an event after the input, from those that it has. Null if the
 * input says nothing about them.
 */
async function timesOf(
  by: Author,
  read: Reader,
  input: Given,
  current: CalendarEvent | null,
): Promise<{ times: Times | null; failure?: never } | { failure: Invalid }> {
  const dated = input.startDate !== undefined || input.endDate !== undefined;
  const timed = [input.start, input.end, input.timeZone].some((value) => value !== undefined);
  if (!dated && !timed) return { times: null };

  // Nothing to keep of a new event, or of the other form.
  const kept = current?.allDay === dated ? current : null;
  if (!kept) {
    const needed = dated ? (["startDate", "endDate"] as const) : (["start", "end"] as const);
    const fields = needed.filter((field) => input[field] === undefined);
    if (fields.length > 0) return { failure: invalid("invalid_input", { fields }) };
  }

  if (dated) {
    const startDate = input.startDate ?? kept!.startDate!;
    const endDate = input.endDate ?? kept!.endDate!;
    if (endDate < startDate) {
      return { failure: invalid("end_before_start", { fields: ["endDate"] }) };
    }
    const none = { startsAt: null, endsAt: null, timezone: null };
    return { times: { allDay: true, startDate, endDate, ...none } };
  }

  const timezone = input.timeZone ?? kept?.timezone ?? (await readTimeZone(by, read));
  // The local time that the event has already keeps its instant: it may be the
  // second of an hour that exists twice.
  const at = (local: string | undefined, present: Date | null | undefined) => {
    if (local === undefined) return present!;
    if (present && localTimeAt(present, timezone) === local) return present;
    return instantOf(local.slice(0, 10), local.slice(11), timezone);
  };
  const startsAt = at(input.start, kept?.startsAt);
  let endsAt = at(input.end, kept?.endsAt);
  if (endsAt < startsAt) {
    // A clock change can turn around two local times that are in order. The
    // event is then as long as they say.
    const local = (given: string | undefined, instant: Date) =>
      Date.parse(`${given ?? localTimeAt(instant, timezone)}Z`);
    const length = local(input.end, endsAt) - local(input.start, startsAt);
    if (length < 0) return { failure: invalid("end_before_start", { fields: ["end"] }) };
    endsAt = new Date(startsAt.getTime() + length);
  }
  const none = { startDate: null, endDate: null };
  return { times: { allDay: false, startsAt, endsAt, timezone, ...none } };
}

export async function createEvent(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const { data, failure } = parse(createEventSchema, input);
  if (failure) return failure;
  const { id: givenId, title, notes } = data;

  return runChange<CalendarEvent>(by, db, async (change) => {
    // The same request again, as for tasks. See `createTask`.
    if (givenId) {
      const existing = await loadItem(change.read, "event", givenId);
      if (existing) return existing.deletedAt ? notFound : ok(existing);
      if (await idOfAnotherKind(change.read, "event", [givenId])) {
        return invalid("invalid_input", { fields: ["id"] });
      }
    }
    const found = await timesOf(by, change.read, data, null);
    if (found.failure) return found.failure;
    // There is one local calendar, which the migration created.
    const [calendar] = await change.read
      .select({ id: calendars.id })
      .from(calendars)
      .where(eq(calendars.provider, "local"))
      .orderBy(asc(calendars.id))
      .limit(1);
    const id = await change.insert("event", {
      ...(givenId && { id: givenId }),
      calendarId: calendar!.id,
      title,
      notes,
      ...found.times!,
    });
    return ok((await loadItem(change.read, "event", id))!);
  });
}

export async function updateEvent(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(updateEventSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { expectedVersion, title, notes } = data;
  const target = { entity: "event" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, event) => {
    const found = await timesOf(by, change.read, data, event);
    if (found.failure) return found.failure;
    await change.update("update", "event", [event.id], { title, notes, ...found.times });
  });
}

// Trash and restore. Both also find trashed events.
async function eventAction(
  by: Author,
  id: string,
  input: unknown,
  db: Database,
  done: (event: CalendarEvent) => boolean,
  run: (change: Change, event: CalendarEvent) => Promise<void>,
): Promise<WriteResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = { entity: "event" as const, id: item.data, ...data };
  return changeItem(by, db, { ...target, withTrashed: true, done }, run);
}

export function trashEvent(by: Author, id: string, input: unknown = {}, db: Database = getDb()) {
  return eventAction(
    by,
    id,
    input,
    db,
    (event) => !!event.deletedAt,
    (change, event) => change.update("trash", "event", [event.id], { deletedAt: change.now }),
  );
}

export function restoreEvent(by: Author, id: string, input: unknown = {}, db: Database = getDb()) {
  return eventAction(
    by,
    id,
    input,
    db,
    (event) => !event.deletedAt,
    (change, event) => change.update("restore", "event", [event.id], { deletedAt: null }),
  );
}

/** An event outside the trash. */
export async function getEvent(
  _by: Author,
  id: string,
  db: Database = getDb(),
): Promise<ReadResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  if (item.failure) return item.failure;
  return withoutQueryDetails(async () => {
    const event = await loadItem(db, "event", item.data);
    return event && !event.deletedAt ? ok(event) : notFound;
  });
}

/**
 * Every event that touches the days from `from` to `to`, by start. The days of a
 * timed event are those of the given zone, or of the user. An all-day event has
 * its days in every zone.
 */
export async function listEvents(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<CalendarEvent[]>> {
  const { data, failure } = parse(listEventsSchema, input);
  if (failure) return failure;
  const { from, to } = data;

  return withoutQueryDetails(async () => {
    const zone = data.timeZone ?? (await readTimeZone(by, db));
    const startOf = (date: string) => instantOf(date, "00:00", zone);
    const first = startOf(from);
    // The schema keeps `to` far from the last date.
    const next = startOf(addDays(to, 1) ?? lastDate);
    const rows = await db
      .select()
      .from(events)
      .where(
        and(
          notTrashed(events),
          or(
            // An end at the start of the range does not count, except for an
            // event without length, which starts there too.
            and(
              lt(events.startsAt, next),
              or(gt(events.endsAt, first), gte(events.startsAt, first)),
              // Implied, and lets the database use the index.
              gte(events.endsAt, first),
            ),
            and(lte(events.startDate, to), gte(events.endDate, from)),
          ),
        ),
      );
    const start = new Map(
      rows.map((row) => [row.id, (row.startsAt ?? startOf(row.startDate!)).getTime()]),
    );
    return ok(rows.sort((a, b) => start.get(a.id)! - start.get(b.id)! || a.id.localeCompare(b.id)));
  });
}

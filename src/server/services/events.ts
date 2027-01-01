// Events. A repeating one is stored once, with its rule and what differs in
// single occurrences. The occurrences of a range are calculated when it is read.
import { and, asc, eq, gt, gte, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

import { instantOf } from "../../lib/due-date";
import { timedInstants } from "../../lib/event-time";
import {
  createEventSchema,
  listEventsSchema,
  occurrenceDateSchema,
  updateEventSchema,
  updateOccurrenceSchema,
} from "../../lib/event-input";
import type { PlainDate } from "../../lib/format";
import { addDays, lastDate } from "../../lib/recurrence/dates";
import { occurrencesBetween } from "../../lib/recurrence/expand";
import { parseRule } from "../../lib/recurrence/rule";
import { itemIdSchema, versionSchema } from "../../lib/task-input";
import { knownZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { calendars, events } from "../db/schema";

import type { Author } from "./actor";
import { changeItem, runChange, type Change } from "./change";
import { withoutQueryDetails } from "./query-error";
import {
  idOfAnotherKind,
  inHistory,
  loadItem,
  notTrashed,
  selectEvents,
  type CalendarEvent,
  type Reader,
} from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type Invalid,
  type NotFound,
  type ReadResult,
  type WriteResult,
} from "./results";
import {
  datesWithoutOccurrence,
  exceptionText,
  exceptionTimes,
  inKnownZones,
  isOccurrence,
  maxCompletions,
  maxExceptions,
  maxExceptionText,
  maxSeriesSpanDays,
  occurrenceTimes,
  overriddenTimes,
  seriesStart,
  settledCompletions,
  spanDays,
  timesOfEvent,
  type EventCompletions,
  type EventException,
  type EventExceptions,
  type EventTimes,
} from "./series";
import { same } from "./snapshot";
import { readTimeZone } from "./user-settings";

export { maxCompletions, maxExceptions, maxSeriesSpanDays };
export type { EventCompletions, EventException, EventExceptions };

/** A range with more is refused, so that thousands of series cannot bind the server. */
export const maxListedEntries = 10_000;
/** A range with more series to expand is refused in the same way. */
export const maxExpandedSeries = 2000;

// One view of the database for all that is read.
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

let toldOfUnknownZone = false;

/** As `inKnownZones`, and says once that a stored zone is unknown. */
function readable<E extends Parameters<typeof inKnownZones>[0]>(event: E, userZone: string): E {
  const known = inKnownZones(event, userZone);
  if (known !== event && !toldOfUnknownZone) {
    toldOfUnknownZone = true;
    console.warn("An event has a time zone that this server does not know.");
  }
  return known;
}

type Given = {
  start?: string;
  end?: string;
  timeZone?: string;
  startDate?: string;
  endDate?: string;
};
type Times = EventTimes;

/**
 * The times of an event after the input, from those that it has. Null if the
 * input says nothing about them.
 */
async function timesOf(
  by: Author,
  read: Reader,
  input: Given,
  current: EventTimes | null,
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
  const present = kept && { startsAt: kept.startsAt!, endsAt: kept.endsAt! };
  const instants = timedInstants(input, present, timezone);
  if (!instants) return { failure: invalid("end_before_start", { fields: ["end"] }) };
  const none = { startDate: null, endDate: null };
  return { times: { allDay: false, ...instants, timezone, ...none } };
}

/** What a series may not be. */
function refusedSeries(rule: string, times: Times): Invalid | null {
  const parsed = parseRule(rule);
  if (!("rule" in parsed)) return invalid("invalid_input", { fields: ["recurrenceRule"] });
  const { until } = parsed.rule;
  if (until && until < seriesStart(times)) {
    return invalid("recurrence_ends_before_start", { fields: ["recurrenceRule"] });
  }
  if (spanDays(times) > maxSeriesSpanDays) {
    return invalid("series_too_long", { fields: [times.allDay ? "endDate" : "end"] });
  }
  return null;
}

export async function createEvent(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const { data, failure } = parse(createEventSchema, input);
  if (failure) return failure;
  const { id: givenId, title, notes, recurrenceRule } = data;

  return runChange<CalendarEvent>(by, db, async (change) => {
    // The same request again, as for tasks. See `createTask`.
    if (givenId) {
      const existing = await loadItem(change.read, "event", givenId);
      if (existing) return existing.deletedAt ? notFound : ok(existing);
      // Deleted for good.
      if (await inHistory(change.read, "event", givenId)) return notFound;
      if (await idOfAnotherKind(change.read, "event", [givenId])) {
        return invalid("invalid_input", { fields: ["id"] });
      }
    }
    const found = await timesOf(by, change.read, data, null);
    if (found.failure) return found.failure;
    const refused = recurrenceRule ? refusedSeries(recurrenceRule, found.times!) : null;
    if (refused) return refused;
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
      recurrenceRule,
      ...found.times!,
    });
    return ok((await loadItem(change.read, "event", id))!);
  });
}

/**
 * Changes an event, or a whole series: what changes applies to every occurrence
 * that has no own value for it. Exceptions are kept by their date. If the rule,
 * the start date or the zone changes so that the series no longer has one of
 * those dates, nothing is written and the dates are named, unless
 * `dropExceptions` removes them. Without a rule, the changed first occurrence
 * becomes the event, as far as the input says nothing else.
 */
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
  const { expectedVersion, dropExceptions } = data;
  const target = { entity: "event" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, stored) => {
    const event = readable(stored, await readTimeZone(by, change.read));
    const found = await timesOf(by, change.read, data, event);
    if (found.failure) return found.failure;
    let { title, notes } = data;
    let times = found.times;
    const next = times ?? timesOfEvent(event);
    if (
      data.keepDays &&
      event.recurrenceRule &&
      times &&
      (seriesStart(next) !== seriesStart(event) || spanDays(next) !== spanDays(event))
    ) {
      return invalid("series_days_change");
    }
    const rule = data.recurrenceRule === undefined ? event.recurrenceRule : data.recurrenceRule;
    // New times replace a zone that is unknown here, which may move the dates.
    const replaced = !!times && stored.timezone !== event.timezone;
    const reshaped =
      replaced ||
      rule !== event.recurrenceRule ||
      seriesStart(next) !== seriesStart(event) ||
      spanDays(next) !== spanDays(event);
    if (rule && reshaped) {
      const refused = refusedSeries(rule, next);
      if (refused) return refused;
    }

    // As stored: what is only read in another zone is not written back.
    let exceptions = stored.exceptions;
    if (rule && reshaped) {
      const lost = datesWithoutOccurrence(rule, seriesStart(next), exceptions);
      if (lost.length > 0) {
        if (!dropExceptions) return invalid("exceptions_without_occurrence", { dates: lost });
        exceptions = Object.fromEntries(
          Object.entries(exceptions).filter(([date]) => !lost.includes(date)),
        );
      }
    } else if (!rule && event.recurrenceRule) {
      // A single event is the first occurrence. A cancelled one has nothing to give.
      const own = event.exceptions[seriesStart(next)];
      const first = own && !own.cancelled ? own : undefined;
      const lost = Object.keys(exceptions)
        .filter((date) => !first || date !== seriesStart(next))
        .sort();
      if (lost.length > 0 && !dropExceptions) {
        return invalid("exceptions_without_occurrence", { dates: lost });
      }
      title ??= first?.title;
      notes ??= first?.notes;
      times ??= overriddenTimes(first);
      exceptions = {};
    }

    // Dates without an occurrence lose their completion, which undo brings back.
    // A single event that stays one has nothing to settle. Rows by date on it are
    // leftovers of an older version of the app, which say nothing about it.
    const settled =
      reshaped && (rule || event.recurrenceRule)
        ? settledCompletions({
            recurrenceRule: rule,
            start: seriesStart(next),
            exceptions,
            completedAt: event.completedAt?.toISOString() ?? null,
            completions: event.recurrenceRule ? stored.completions : {},
          })
        : null;
    await change.update("update", "event", [event.id], {
      title,
      notes,
      recurrenceRule: data.recurrenceRule,
      ...times,
      ...(settled && {
        completedAt: settled.completedAt ? new Date(settled.completedAt) : null,
      }),
    });
    await change.setEventExceptions("update", event.id, exceptions);
    if (settled) await change.setEventCompletions("update", event.id, settled.completions);
  });
}

/**
 * One action on the occurrence on `date` of a series. `run` gets its exception
 * and returns the one that it has afterwards, or none.
 */
async function occurrenceAction(
  by: Author,
  id: string,
  date: string,
  expectedVersion: number | undefined,
  db: Database,
  run: (
    change: Change,
    event: CalendarEvent,
    date: PlainDate,
    exception: EventException | undefined,
    /** The exception as stored, with zones that may be unknown here. */
    own: EventException | undefined,
  ) => Promise<{ exception?: EventException; failure?: never } | { failure: Invalid | NotFound }>,
): Promise<WriteResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  const day = parse(occurrenceDateSchema, date);
  if (item.failure) return item.failure;
  if (day.failure) return invalid("invalid_input", { fields: ["date"] });
  const target = { entity: "event" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, stored) => {
    const event = readable(stored, await readTimeZone(by, change.read));
    const { recurrenceRule } = event;
    if (!recurrenceRule) return invalid("not_recurring");
    if (!isOccurrence(recurrenceRule, seriesStart(event), day.data)) {
      return invalid("not_an_occurrence", { fields: ["date"] });
    }
    const present = event.exceptions[day.data];
    const own = stored.exceptions[day.data];
    const result = await run(change, event, day.data, present, own);
    if (result.failure) return result.failure;
    const exceptions: EventExceptions = { ...stored.exceptions };
    if (result.exception) exceptions[day.data] = result.exception;
    else delete exceptions[day.data];
    // Only a new one can be too much.
    if (!present && result.exception && Object.keys(exceptions).length > maxExceptions) {
      return invalid("too_many_exceptions");
    }
    // Text from before the limit stays, and may get shorter.
    const text = exceptionText(exceptions);
    if (text > maxExceptionText && text > exceptionText(stored.exceptions)) {
      return invalid("too_much_changed_text");
    }
    await change.setEventExceptions("update", event.id, exceptions);
    if (result.exception?.cancelled) {
      const completions: EventCompletions = { ...stored.completions };
      delete completions[day.data];
      await change.setEventCompletions("update", event.id, completions);
    }
  });
}

/**
 * Changes one occurrence. What is then as in the series is not stored, so it
 * follows later changes of the series. A cancelled one is not found.
 */
export async function updateOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const { data, failure } = parse(updateOccurrenceSchema, input);
  if (failure) return failure;

  return occurrenceAction(
    by,
    id,
    date,
    data.expectedVersion,
    db,
    async (change, event, day, present, own) => {
      if (present?.cancelled) return { failure: notFound };
      const series = occurrenceTimes(event)(day);
      const shown = overriddenTimes(present) ?? series;
      const found = await timesOf(by, change.read, data, shown);
      if (found.failure) return { failure: found.failure };
      const title = data.title ?? present?.title ?? event.title;
      const notes = data.notes ?? present?.notes ?? event.notes;
      const times = found.times ?? shown;
      // As for the series itself, see `refusedSeries`.
      if (found.times && spanDays(times) > maxSeriesSpanDays) {
        const fields = [times.allDay ? "endDate" : "end"];
        return { failure: invalid("series_too_long", { fields }) };
      }
      // Without new times, its own stay as stored, also with a zone that is unknown here.
      const kept = overriddenTimes(own);
      const differs = !same(exceptionTimes(times), exceptionTimes(series));
      const exception = {
        ...(title !== event.title && { title }),
        ...(notes !== event.notes && { notes }),
        ...(found.times ? differs && exceptionTimes(times) : kept && exceptionTimes(kept)),
      };
      return { exception: Object.keys(exception).length > 0 ? exception : undefined };
    },
  );
}

/** Takes one occurrence out of its series, with what was changed in it. */
export async function cancelOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const { data, failure } = parse(versionSchema, input);
  if (failure) return failure;
  return occurrenceAction(by, id, date, data.expectedVersion, db, async () => ({
    exception: { cancelled: true },
  }));
}

/** Makes a changed or cancelled occurrence follow its series again. */
export async function resetOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown = {},
  db: Database = getDb(),
): Promise<WriteResult<CalendarEvent>> {
  const { data, failure } = parse(versionSchema, input);
  if (failure) return failure;
  return occurrenceAction(by, id, date, data.expectedVersion, db, async () => ({}));
}

/** Completes or opens a single event. Nothing is written if it is so already. */
async function markEvent(
  by: Author,
  id: string,
  input: unknown,
  db: Database,
  completed: boolean,
): Promise<WriteResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = { entity: "event" as const, id: item.data, ...data };
  const done = (event: CalendarEvent) =>
    !event.recurrenceRule && !!event.completedAt === completed;

  return changeItem(by, db, { ...target, done }, async (change, event) => {
    if (event.recurrenceRule) return invalid("event_repeats");
    await change.update(completed ? "complete" : "reopen", "event", [event.id], {
      completedAt: completed ? change.now : null,
    });
  });
}

export function completeEvent(by: Author, id: string, input: unknown = {}, db: Database = getDb()) {
  return markEvent(by, id, input, db, true);
}

export function reopenEvent(by: Author, id: string, input: unknown = {}, db: Database = getDb()) {
  return markEvent(by, id, input, db, false);
}

/** The same for the occurrence on `date` of a series. A cancelled one is not found. */
async function markOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown,
  db: Database,
  completed: boolean,
): Promise<WriteResult<CalendarEvent>> {
  const item = parse(itemIdSchema, id);
  const day = parse(occurrenceDateSchema, date);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (day.failure) return invalid("invalid_input", { fields: ["date"] });
  if (failure) return failure;
  const { expectedVersion } = data;

  return runChange<CalendarEvent>(by, db, async (change) => {
    const stored = await loadItem(change.read, "event", item.data);
    if (!stored || stored.deletedAt) return notFound;
    const event = readable(stored, await readTimeZone(by, change.read));
    if (!event.recurrenceRule) return invalid("not_recurring");
    if (!isOccurrence(event.recurrenceRule, seriesStart(event), day.data)) {
      return invalid("not_an_occurrence", { fields: ["date"] });
    }
    if (event.exceptions[day.data]?.cancelled) return notFound;
    // Already so: there is nothing to overwrite, so also with an old version.
    if (!!stored.completions[day.data] === completed) return ok(stored);
    if (expectedVersion !== undefined && stored.version !== expectedVersion) {
      return { status: "conflict", current: stored };
    }
    const completions: Parameters<Change["setEventCompletions"]>[2] = { ...stored.completions };
    if (completed) completions[day.data] = change.now;
    else delete completions[day.data];
    if (completed && Object.keys(completions).length > maxCompletions) {
      return invalid("too_many_completions");
    }
    const action = completed ? "complete" : "reopen";
    await change.setEventCompletions(action, stored.id, completions);
    return ok((await loadItem(change.read, "event", stored.id))!);
  });
}

export function completeOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return markOccurrence(by, id, date, input, db, true);
}

export function reopenOccurrence(
  by: Author,
  id: string,
  date: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return markOccurrence(by, id, date, input, db, false);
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
 * A single event, or one occurrence of a series with its own title, notes, times
 * and completion.
 */
export type ListedEvent = Omit<CalendarEvent, "exceptions" | "completions"> & {
  /** The date of the occurrence in its series. Null for a single event. */
  occurrenceDate: PlainDate | null;
  /** The occurrence differs from the series. */
  changed: boolean;
};

type Range = { from: PlainDate; to: PlainDate; first: Date; next: Date };

/** Whether the times touch the range, by the same rule as for single events. */
function touches(times: EventTimes, { from, to, first, next }: Range) {
  if (times.allDay) return times.startDate! <= to && times.endDate! >= from;
  // An end at the start of the range does not count, except for an event without
  // length, which starts there too.
  return times.startsAt! < next && (times.endsAt! > first || times.startsAt! >= first);
}

// The viewer may be in a zone that is more than a day ahead of that of the series.
const ZONE_DAYS = 2;

/** The occurrences of a series that touch the range. */
function occurrencesIn(series: CalendarEvent, range: Range): ListedEvent[] {
  const { exceptions, completions, ...event } = series;
  const times = occurrenceTimes(event);
  const dates = new Set(
    occurrencesBetween(
      event.recurrenceRule!,
      seriesStart(event),
      addDays(range.from, -spanDays(event) - ZONE_DAYS)!,
      addDays(range.to, ZONE_DAYS) ?? lastDate,
    ),
  );
  // An occurrence may have been moved into the range from anywhere.
  for (const [date, exception] of Object.entries(exceptions)) {
    if (overriddenTimes(exception)) dates.add(date);
  }
  return [...dates].flatMap((date) => {
    const exception = exceptions[date];
    if (exception?.cancelled) return [];
    const found = overriddenTimes(exception) ?? times(date);
    if (!touches(found, range)) return [];
    return [
      {
        ...event,
        ...found,
        title: exception?.title ?? event.title,
        notes: exception?.notes ?? event.notes,
        completedAt: completions[date] ? new Date(completions[date]) : null,
        occurrenceDate: date,
        changed: !!exception,
      },
    ];
  });
}

/** A series without what differs in its occurrences. */
export type ListedSeries = Omit<CalendarEvent, "exceptions" | "completions">;

/**
 * Every event and occurrence that touches the days from `from` to `to`, by start.
 * The days of a timed event are those of the given zone, or of the user. An
 * all-day event has its days in every zone.
 */
export async function listEvents(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<ListedEvent[]>> {
  const result = await listCalendar(by, input, db);
  return result.status === "ok" ? ok(result.value.events) : result;
}

/** As `listEvents`, with the series of the listed occurrences, read at the same time. */
export async function listCalendar(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<ReadResult<{ events: ListedEvent[]; series: ListedSeries[] }>> {
  const { data, failure } = parse(listEventsSchema, input);
  if (failure) return failure;
  const { from, to } = data;

  return withoutQueryDetails(async () => {
    const userZone = knownZone(await readTimeZone(by, db));
    const zone = data.timeZone ?? userZone;
    const startOf = (date: string) => instantOf(date, "00:00", zone);
    const first = startOf(from);
    // The schema keeps `to` far from the last date.
    const next = startOf(addDays(to, 1) ?? lastDate);
    const range = { from, to, first, next };
    const latest = addDays(to, ZONE_DAYS) ?? lastDate;
    const { singles, series } = await db.transaction(async (read) => {
      const singles = await selectEvents(
        read,
        and(
          notTrashed(events),
          isNull(events.recurrenceRule),
          or(
            // As `touches` says it.
            and(
              lt(events.startsAt, next),
              or(gt(events.endsAt, first), gte(events.startsAt, first)),
              // Implied, and lets the database use the index.
              gte(events.endsAt, first),
            ),
            and(lte(events.startDate, to), gte(events.endDate, from)),
          ),
        ),
        // As for the series below.
        maxListedEntries + 1,
      );
      const series = await selectEvents(
        read,
        and(
          notTrashed(events),
          isNotNull(events.recurrenceRule),
          or(
            // Began by the end of the range and not ended before it.
            and(
              or(lt(events.startsAt, startOf(latest)), lte(events.startDate, latest)),
              or(
                isNull(events.recurrenceLastDay),
                gte(events.recurrenceLastDay, addDays(from, -ZONE_DAYS)!),
              ),
            ),
            // Or with an occurrence that was moved into it.
            sql`exists (select 1 from event_exceptions x where x.event_id = ${events.id}
              and ((x.starts_at < ${next.toISOString()} and x.ends_at >= ${first.toISOString()})
                or (x.start_date <= ${to} and x.end_date >= ${from})))`,
          ),
        ),
        // One more says that there are too many, without reading them all.
        maxExpandedSeries + 1,
        // Only those that an occurrence in the range can have, see `occurrencesIn`.
        { from: addDays(from, -maxSeriesSpanDays - ZONE_DAYS)!, to: latest },
      );

      return { singles, series };
    }, snapshot);
    if (series.length > maxExpandedSeries) return invalid("too_many_entries");

    const listed = singles.map((found) => {
      const event: ListedEvent & Partial<Pick<CalendarEvent, "exceptions" | "completions">> = {
        ...readable(found, userZone),
        occurrenceDate: null,
        changed: false,
      };
      delete event.exceptions;
      delete event.completions;
      return event;
    });
    const shown: ListedSeries[] = [];
    for (const stored of series) {
      const found = readable(stored, userZone);
      // Stops the work as soon as it is too much.
      if (listed.length > maxListedEntries) break;
      const occurrences = occurrencesIn(found, range);
      if (occurrences.length === 0) continue;
      listed.push(...occurrences);
      const own: ListedSeries & Partial<Pick<CalendarEvent, "exceptions" | "completions">> = {
        ...found,
      };
      delete own.exceptions;
      delete own.completions;
      shown.push(own);
    }
    if (listed.length > maxListedEntries) return invalid("too_many_entries");

    const start = (event: ListedEvent) =>
      (event.startsAt ?? startOf(event.startDate!)).getTime();
    return ok({
      series: shown,
      events: listed
        .map((event) => ({ event, at: start(event) }))
        .sort(
          (a, b) =>
            a.at - b.at ||
            a.event.id.localeCompare(b.event.id) ||
            (a.event.occurrenceDate ?? "").localeCompare(b.event.occurrenceDate ?? ""),
        )
        .map(({ event }) => event),
    });
  });
}

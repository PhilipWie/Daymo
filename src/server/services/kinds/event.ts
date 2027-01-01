// Events.
import { isNotNull } from "drizzle-orm";

import { eventCompletions, eventExceptions, events } from "../../db/schema";

import type { Author } from "../actor";
import type { Change } from "../change";
import { isAnyOf, selectEvents, type Reader } from "../queries";
import {
  datesWithoutOccurrence,
  exceptionText,
  inKnownZones,
  maxCompletions,
  maxExceptions,
  maxExceptionText,
  maxSeriesSpanDays,
  overriddenTimes,
  seriesLastDay,
  seriesStart,
  settledCompletions,
  spanDays,
  type EventCompletions,
  type EventExceptions,
} from "../series";
import type { Snapshot } from "../snapshot";
import { readTimeZone } from "../user-settings";

import {
  after,
  changes,
  columnValues,
  refuse,
  type KindDescription,
  type KindPlan,
  type Plan,
  type Planned,
  type TrashedItem,
} from "./kind";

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

/** What says on which dates a series has occurrences, and in which zone. */
const shape = [
  "recurrenceRule",
  "allDay",
  "startsAt",
  "endsAt",
  "timezone",
  "startDate",
  "endDate",
];

/** The changed dates that the undo may leave without an occurrence. */
function datesToCheck(item: Planned): EventExceptions {
  const next = (after(item).exceptions ?? {}) as EventExceptions;
  if (shape.some((name) => changes(item, name))) return next;
  // Else only those that come back: what is there already stays as it is.
  const present = (item.current.exceptions ?? {}) as EventExceptions;
  return Object.fromEntries(Object.entries(next).filter(([date]) => !(date in present)));
}

/** The same rules for a series as when it is saved. */
function checkSeries(event: Snapshot, toCheck: EventExceptions) {
  const series = event as Parameters<typeof seriesStart>[0];
  const exceptions = (event.exceptions ?? {}) as EventExceptions;
  const dates = Object.keys(exceptions);
  const rule = event.recurrenceRule as string | null;
  if (dates.length > maxExceptions) refuse("event_too_many_exceptions");
  if (!rule) {
    if (Object.keys(toCheck).length > 0) refuse("event_exception_without_occurrence");
    return;
  }
  const changed = Object.values(exceptions).flatMap((each) => overriddenTimes(each) ?? []);
  if ([series, ...changed].some((times) => spanDays(times) > maxSeriesSpanDays)) {
    refuse("event_series_too_long");
  }
  if (datesWithoutOccurrence(rule, seriesStart(series), toCheck).length > 0) {
    refuse("event_exception_without_occurrence");
  }
}

/**
 * Puts into the plan what is completed afterwards, as when a series is changed
 * directly. What the undo brings back must not get lost by that.
 */
function settle(item: Planned, event: Parameters<typeof seriesStart>[0]) {
  const touched = [...shape, "exceptions", "completions", "completedAt"];
  if (!touched.some((name) => changes(item, name))) return;
  const next = after(item);
  const rule = next.recurrenceRule as string | null;
  const start = seriesStart(event);
  const settled = settledCompletions({
    recurrenceRule: rule,
    start,
    exceptions: (next.exceptions ?? {}) as EventExceptions,
    completedAt: (next.completedAt ?? null) as string | null,
    completions: (next.completions ?? {}) as EventCompletions,
  });
  const present = (item.current.completions ?? {}) as EventCompletions;
  const returning = Object.keys((item.values.completions ?? {}) as EventCompletions).filter(
    (date) => !(date in present),
  );
  // Of a single event again, if the repetition is gone meanwhile.
  const becomesEvent = (date: string) => !rule && date === start;
  const ofEvent = !!rule && !!item.values.completedAt && !item.current.completedAt;
  if (
    returning.some((date) => !(date in settled.completions) && !becomesEvent(date)) ||
    (ofEvent && !(start in settled.completions))
  ) {
    refuse("event_completion_without_occurrence");
  }
  const count = Object.keys(settled.completions).length;
  if (count > maxCompletions && count > Object.keys(present).length) {
    refuse("event_too_many_completions");
  }
  Object.assign(item.values, settled);
}

// A field that another change wrote later stays, and may not fit what comes back.
async function check(read: Reader, plan: Plan, by: Author) {
  if (plan.event.updates.size === 0) return;
  const timeZone = await readTimeZone(by, read);
  const textOf = (item?: Snapshot) =>
    exceptionText((item?.exceptions ?? {}) as EventExceptions);
  for (const event of plan.event.updates.values()) {
    const next = after(event);
    if (!fits(next)) refuse("event_end_before_start");
    // Text from before the limit stays, may get shorter and may come back.
    const text = textOf(next);
    const had = Math.max(textOf(event.current), textOf(event.before));
    if (text > maxExceptionText && text > had) refuse("event_too_much_text");
    const readable = next as Snapshot & { timezone: string | null };
    const known = inKnownZones(readable, timeZone);
    checkSeries(known, datesToCheck(event));
    settle(event, known as Parameters<typeof seriesStart>[0]);
  }
}

async function apply(change: Change, updates: KindPlan["updates"]) {
  for (const item of updates.values()) {
    await change.update(item.action, "event", [item.id], columnValues(events, item, change.now));
    const { exceptions, completions } = item.values;
    if (exceptions) {
      await change.setEventExceptions(item.action, item.id, exceptions as EventExceptions);
    }
    if (completions) {
      await change.setEventCompletions(item.action, item.id, completions as EventCompletions);
    }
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
      recurrenceRule: events.recurrenceRule,
    })
    .from(events)
    .where(isNotNull(events.deletedAt));
  // Nothing takes an event along.
  return rows.map(({ allDay, startsAt, endsAt, startDate, endDate, recurrenceRule, ...row }) => ({
    ...row,
    repeats: !!recurrenceRule,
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
  load: (read: Reader, ids: string[]) => selectEvents(read, isAnyOf(events.id, ids)),
  derive: (event: Snapshot) => ({
    recurrenceLastDay: seriesLastDay(event as Parameters<typeof seriesLastDay>[0]),
  }),
  titleField: "title",
  history: {
    hidden: ["calendarId", "externalId", "externalEtag"],
    defaults: { allDay: false },
  },
  links: [
    { table: eventExceptions, column: eventExceptions.eventId },
    { table: eventCompletions, column: eventCompletions.eventId },
  ],
  undo: { check, apply },
  trash: { read: readTrashed },
} satisfies KindDescription;

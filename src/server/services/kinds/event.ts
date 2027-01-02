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

const datesOfCancelled = (exceptions: EventExceptions) =>
  Object.keys(exceptions).filter((date) => exceptions[date]!.cancelled);

function putCompletions(item: Planned, completions: EventCompletions) {
  const count = Object.keys(completions).length;
  const present = Object.keys((item.current.completions ?? {}) as EventCompletions).length;
  if (count > maxCompletions && count > present) refuse("event_too_many_completions");
  item.values.completions = completions;
}

/**
 * Puts into the plan what is completed afterwards. Only a change of the series
 * itself looks at all completions, as a direct one does. Else only those that
 * the undo brings back and the dates that it cancels count: what is there
 * already stays as it is. What comes back must not get lost.
 */
function settle(item: Planned, event: Parameters<typeof seriesStart>[0]) {
  const next = after(item);
  const rule = next.recurrenceRule as string | null;
  const wasSeries = !!item.current.recurrenceRule;
  const start = seriesStart(event);
  const exceptions = (next.exceptions ?? {}) as EventExceptions;
  const planned = (next.completions ?? {}) as EventCompletions;
  const present = (item.current.completions ?? {}) as EventCompletions;
  const returning = Object.fromEntries(
    Object.entries((item.values.completions ?? {}) as EventCompletions).filter(
      ([date]) => !(date in present),
    ),
  );
  const completedAt = (next.completedAt ?? null) as string | null;

  // Back to how it was as a single event: rows by date are leftovers of an older
  // version of the app there, and come back as they were, without meaning.
  if (!rule && item.before && !item.before.recurrenceRule) {
    if (!wasSeries) return;
    const ticked = start in returning ? null : (planned[start] ?? null);
    item.values.completedAt = completedAt ?? ticked;
    putCompletions(item, returning);
    return;
  }
  // Of an occurrence, whose series is a single event by now.
  if (!rule && !wasSeries) {
    const dates = Object.keys(returning);
    if (dates.length === 0) return;
    if (dates.some((date) => date !== start)) refuse("event_completion_without_occurrence");
    item.values.completedAt = completedAt ?? returning[start]!;
    item.values.completions = present;
    return;
  }

  // Of a single event that is a series by now.
  const ofEvent = !item.current.completedAt && !!item.values.completedAt;
  if (rule && wasSeries && !shape.some((name) => changes(item, name))) {
    // A completion of the first date that is there by now is the later one.
    const back = ofEvent ? { [start]: completedAt!, ...planned, ...returning } : returning;
    const before = datesOfCancelled((item.current.exceptions ?? {}) as EventExceptions);
    const cancelled = datesOfCancelled(exceptions).filter((date) => !before.includes(date));
    if (
      datesWithoutOccurrence(rule, start, back).length > 0 ||
      Object.keys(back).some((date) => exceptions[date]?.cancelled)
    ) {
      refuse("event_completion_without_occurrence");
    }
    if (ofEvent) item.values.completedAt = null;
    if (Object.keys(back).length === 0 && cancelled.length === 0) return;
    const completions = { ...planned, ...back };
    for (const date of cancelled) delete completions[date];
    putCompletions(item, completions);
    return;
  }

  // Only an older version of the app ends a repetition without knowing of the
  // completions: its entry has none, and the rows are still those of the series.
  const keptRows = !!item.before?.recurrenceRule && !("completions" in item.before);
  const ofSeries = keptRows
    ? { ...planned, ...(completedAt && { [start]: completedAt }) }
    : planned;
  const settled = settledCompletions({
    recurrenceRule: rule,
    start,
    exceptions,
    completedAt,
    // Else rows of a single event are leftovers, which say nothing.
    completions: wasSeries || keptRows ? ofSeries : returning,
  });
  if (
    Object.keys(returning).some((date) => !(date in settled.completions)) ||
    (ofEvent && !(start in settled.completions))
  ) {
    refuse("event_completion_without_occurrence");
  }
  item.values.completedAt = settled.completedAt;
  putCompletions(item, settled.completions);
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

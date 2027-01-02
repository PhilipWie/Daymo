// The tools about single events. list_events reads several.
import { z } from "zod";

import { occurrenceDateSchema } from "../../lib/event-input";
import { maxLength } from "../../lib/task-input";
import { knownZone, localTimeAt } from "../../lib/time-zone";
import {
  cancelOccurrence,
  completeEvent,
  completeOccurrence,
  createEvent,
  getEvent,
  reopenEvent,
  reopenOccurrence,
  updateEvent,
  updateOccurrence,
} from "../services/events";
import type { CalendarEvent } from "../services/records";
import { invalid } from "../services/results";
import { inKnownZones, occurrenceOf, seriesStart } from "../services/series";

import { entrySchema, eventEntry, shortened, userZone } from "./calendar";
import { createOnce, idempotencyKey } from "./idempotency";
import { conflictError, explain, ToolError, unwrap } from "./results";
import { localTimes, timeFormats } from "./times";
import { defineTool } from "./tool";

const MAX_CHANGED = 50;

const notFound =
  "Event not found. Call list_events for valid IDs. One in the trash must be restored first.";

const eventSchema = entrySchema.extend({
  notes: z.string().optional(),
  notesTruncated: z.boolean().optional(),
  recurrenceRule: z.string().nullable().describe("An RFC 5545 rule, or null."),
  eventTimeZone: z
    .string()
    .nullable()
    .describe("The zone in which its local times are meant. Null for an all-day event."),
});

/** An event or an occurrence, with its notes cut unless they are asked for whole. */
function view(
  event: Parameters<typeof eventEntry>[0] & Pick<CalendarEvent, "notes" | "timezone">,
  zone: string,
  whole = false,
): z.input<typeof eventSchema> {
  return {
    ...eventEntry(event, zone),
    ...(whole
      ? { notes: event.notes, notesTruncated: false }
      : shortened(event.notes)),
    recurrenceRule: event.recurrenceRule,
    eventTimeZone: event.timezone,
  };
}

/** The occurrence on this date of a series, or null if it was cancelled. */
function occurrenceOn(event: CalendarEvent, date: string, userZoneName: string) {
  if (!occurrenceDateSchema.safeParse(date).success) {
    throw new ToolError("Invalid input. Check: occurrenceDate.");
  }
  if (!event.recurrenceRule) unwrap(invalid("not_recurring"));
  const found = occurrenceOf(inKnownZones(event, userZoneName), date);
  if (!found && !event.exceptions[date]?.cancelled) unwrap(invalid("not_an_occurrence"));
  return found;
}

const eventId = z.uuid().describe("The ID of the event, from list_events.");
const occurrenceDate = z
  .string()
  .max(10)
  .describe("Of a series: the `occurrenceDate` of the occurrence in list_events, as YYYY-MM-DD.");

const fields = {
  title: z.string().max(maxLength.title),
  notes: z.string().max(maxLength.notes).describe("Plain text or Markdown."),
  start: z.string().max(40).describe(`Of a timed event: ${timeFormats}.`),
  end: z.string().max(40).describe("Of a timed event, in the same formats as start."),
  timeZone: z
    .string()
    .max(100)
    .describe("The IANA zone of start and end, such as America/New_York."),
  startDate: z.string().max(10).describe("Of an all-day event: its first day, YYYY-MM-DD."),
  endDate: z
    .string()
    .max(10)
    .describe("Of an all-day event: its last day, included. The same as startDate for one day."),
  recurrenceRule: z
    .string()
    .max(200)
    .describe(
      "Makes the event repeat from its start: an RFC 5545 rule without 'RRULE:'. " +
        "Examples: FREQ=WEEKLY;BYDAY=MO,TH and FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1;COUNT=4.",
    ),
};

const get = defineTool({
  name: "get_event",
  scope: "read",
  title: "Get event",
  description: [
    "Returns one event in full: its whole notes, which list_events cuts, its recurrence rule,",
    "its time zone and its version. Use it before you replace the notes of an event.",
    "Of a repeating event, `event` is the series with the times of its first occurrence, and",
    "`changedOccurrences` lists what differs in single ones, cancelled ones included.",
    "With `occurrenceDate`, `occurrence` shows that one as it is now, with its whole notes.",
    "`completed` says whether it is marked as done. Each occurrence of a series has its own:",
    "give `occurrenceDate` or use list_events, as that of the series is always false.",
    "An event in the trash is not found. Times have the offset of the zone of the user.",
  ].join(" "),
  input: z.strictObject({ id: eventId, occurrenceDate: occurrenceDate.optional() }),
  output: z.object({
    event: eventSchema,
    occurrence: eventSchema.nullable().optional().describe("Null if it is cancelled."),
    changedOccurrences: z.array(
      z.object({
        occurrenceDate: z.string(),
        cancelled: z.boolean(),
        title: z.string().optional(),
        start: z.string().optional(),
        end: z.string().optional(),
        notes: z.string().optional(),
        notesTruncated: z.boolean().optional(),
      }),
    ),
    changedOccurrenceCount: z
      .int()
      .describe(`All of them. At most the ${MAX_CHANGED} latest are listed.`),
    timeZone: z.string().describe("The time zone of the user, of all times."),
  }),
  async run(author, input) {
    const event = unwrap(await getEvent(author, input.id), { notFound }).value;
    const zone = await userZone(author);
    const dates = Object.keys(event.exceptions).sort();
    const known = inKnownZones(event, zone);
    const one =
      input.occurrenceDate === undefined
        ? undefined
        : occurrenceOn(event, input.occurrenceDate, zone);
    return {
      event: view(event, zone, true),
      ...(one !== undefined && { occurrence: one && view(one, zone, true) }),
      changedOccurrences: dates.slice(-MAX_CHANGED).map((date) => {
        if (event.exceptions[date]!.cancelled) return { occurrenceDate: date, cancelled: true };
        // None for a date that the rule does not have, so not by `occurrenceOn`.
        const found = occurrenceOf(known, date);
        if (!found) return { occurrenceDate: date, cancelled: false };
        const { title, start, end } = eventEntry(found, zone);
        return {
          occurrenceDate: date,
          cancelled: false,
          title,
          start,
          end,
          ...shortened(found.notes),
        };
      }),
      changedOccurrenceCount: dates.length,
      timeZone: zone,
    };
  },
});

const create = defineTool({
  name: "create_event",
  scope: "read_write",
  title: "Create event",
  description: [
    "Creates an event in the calendar: an appointment or anything else at a fixed time.",
    "To plan time for working on a task, use schedule_task instead.",
    "A timed event needs `start` and `end`, an all-day event `startDate` and `endDate`.",
    "An offset in a time does not set the zone of the event: see `timeZone`.",
    'Example: { "title": "Dentist", "start": "2027-01-05T09:00", "end": "2027-01-05T09:45" }.',
    "Without `timeZone` the local times are those of the user. Events may overlap:",
    "call find_free_slots first if it should be free time.",
    "Give an `idempotencyKey` so that a retry does not create a second event.",
  ].join(" "),
  input: z.strictObject({
    title: fields.title,
    notes: fields.notes.optional(),
    start: fields.start.optional(),
    end: fields.end.optional(),
    timeZone: fields.timeZone
      .describe(
        "The IANA zone of the event, such as America/New_York. The default is that of the " +
          "user, also for times with an offset. Give it for a repeating event in another zone, " +
          "or it follows the clock changes of the user's zone.",
      )
      .optional(),
    startDate: fields.startDate.optional(),
    endDate: fields.endDate.optional(),
    recurrenceRule: fields.recurrenceRule.optional(),
    idempotencyKey,
  }),
  output: z.object({
    event: eventSchema,
    created: z.boolean().describe("False: an earlier call with this key created it."),
    timeZone: z.string().describe("The time zone of the user, of all times."),
  }),
  async run(author, { idempotencyKey: key, ...input }) {
    const zone = await userZone(author);
    const times = localTimes(input, zone);
    const result = await createOnce(author, { tool: "create_event", kind: "event", key }, (id) =>
      createEvent(author, { ...times, ...(id && { id }) }),
    );
    return { event: view(result.value, zone), created: !!result.changeId, timeZone: zone };
  },
});

const scopes = ["single", "occurrence", "series"] as const;

const updateInput = z.strictObject({
  id: eventId,
  version: z.int().min(1).describe("The `version` of the event as you have read it."),
  scope: z
    .enum(scopes)
    .describe(
      "single: an event that does not repeat. For a repeating one, occurrence: only the " +
        "one on occurrenceDate. series: all of them.",
    ),
  occurrenceDate: occurrenceDate.optional(),
  cancel: z.boolean().describe("With scope occurrence: takes this one out.").optional(),
  title: fields.title.optional(),
  notes: fields.notes.optional(),
  start: fields.start
    .describe(
      `Of a timed event, only together with end: ${timeFormats}. With scope series it is on ` +
        "the first day of the series, not that of a later occurrence.",
    )
    .optional(),
  end: fields.end
    .describe(
      "Of a timed event, in the same formats as start. Alone it changes the length. With " +
        "scope series it keeps the number of days.",
    )
    .optional(),
  timeZone: fields.timeZone.optional(),
  startDate: fields.startDate
    .describe("Of an all-day event, only together with endDate: its first day, YYYY-MM-DD.")
    .optional(),
  endDate: fields.endDate.optional(),
  moveSeries: z
    .boolean()
    .describe(
      "With scope series: agrees that the series moves to another first day or number of " +
        "days. Another first day loses or moves earlier occurrences. Only after the user has agreed.",
    )
    .optional(),
  recurrenceRule: fields.recurrenceRule
    .nullable()
    .describe("Not for one occurrence. null ends the repetition, else an RFC 5545 rule.")
    .optional(),
  dropChangedOccurrences: z
    .boolean()
    .describe(
      "With scope series: agrees to lose changed and cancelled occurrences that the new " +
        "series no longer has. Only after the user has agreed.",
    )
    .optional(),
});

/** Why the scope or an argument does not fit the event. */
function refusedScope(event: CalendarEvent, input: z.output<typeof updateInput>) {
  const { scope, occurrenceDate, cancel } = input;
  if (event.recurrenceRule && scope === "single") {
    return (
      "This event repeats. Use scope occurrence with an occurrenceDate to change one of them, " +
      "or scope series to change all."
    );
  }
  if (!event.recurrenceRule && scope !== "single") {
    return "This event does not repeat. Use scope single.";
  }
  if (scope !== "series" && input.moveSeries !== undefined) {
    return "moveSeries goes only with scope series.";
  }
  if (scope !== "occurrence") {
    if (occurrenceDate !== undefined) return "occurrenceDate goes only with scope occurrence.";
    if (cancel) {
      return "cancel goes only with scope occurrence. move_to_trash removes a whole event.";
    }
    return;
  }
  if (occurrenceDate === undefined) return "Scope occurrence needs the occurrenceDate.";
  const others = ["recurrenceRule", "dropChangedOccurrences"] as const;
  if (others.some((field) => input[field] !== undefined)) {
    return "recurrenceRule and dropChangedOccurrences concern the series, not one occurrence.";
  }
}

/** With the whole notes, or an agent could overwrite what it has not seen. */
const changedSince = (event: CalendarEvent, zone: string) =>
  conflictError(
    view(event, zone, true),
    "If you change the notes, merge yours with the present ones. This is the event or the " +
      "series: read a single occurrence again with get_event.",
  );

/** Why a new start alone is refused: the length would change without a word. */
function refusedStartAlone(
  given: { start?: string; end?: string; startDate?: string; endDate?: string },
  present: Parameters<typeof eventEntry>[0],
  zone: string,
) {
  for (const [start, end] of [
    ["start", "end"],
    ["startDate", "endDate"],
  ] as const) {
    if (given[start] === undefined || given[end] !== undefined) continue;
    const now = eventEntry(present, zone);
    return (
      `${start} alone would change how long it takes. It is now from ${now.start} to ` +
      `${now.end}. Send both ${start} and ${end}.`
    );
  }
}

/** Why the series would not stay on its days, and what to send instead. */
function refusedDays(
  series: CalendarEvent,
  times: { start?: string; startDate?: string; timeZone?: string },
  userZoneName: string,
) {
  const event = inKnownZones(series, userZoneName);
  const local = (at: Date) => localTimeAt(at, event.timezone!);
  const present = event.allDay
    ? `from ${event.startDate} to ${event.endDate}`
    : `from ${local(event.startsAt!)} to ${local(event.endsAt!)} in ${event.timezone}`;
  const first = seriesStart(event);
  const begins =
    `Nothing was changed: the series begins on ${first}, its first occurrence is ${present}. `;
  const agree = "If that is intended, ask the user, then call again with moveSeries: true.";
  const start = times.startDate ?? times.start?.slice(0, 10);
  if (start === undefined && times.timeZone !== undefined) {
    return (
      `${begins}In ${times.timeZone} its times fall on other days, so the series would move. ` +
      "To keep the local times in the new zone, send start and end too, on the first day. " +
      agree
    );
  }
  if (start === undefined || start === first) {
    return (
      `${begins}The first day stays, but each occurrence would cover another number of days ` +
      `than now. ${agree}`
    );
  }
  return (
    `${begins}The new times start on another day, so earlier occurrences would be lost or ` +
    `moved. To change only the time of day, send start and end on ${first} with the new time. ` +
    agree
  );
}

const changes = ["title", "notes", "start", "end", "timeZone", "startDate", "endDate"] as const;

const update = defineTool({
  name: "update_event",
  scope: "read_write",
  title: "Change event",
  description: [
    "Changes an event. Give its `id`, the `version` that you have read, the `scope` and only",
    "the fields to change. A repeating event is a series: with scope occurrence only the",
    "occurrence on `occurrenceDate` changes, or is cancelled with `cancel`, and with scope",
    "series all of them change that have no own value. Ask the user which they mean if unclear.",
    'Example, one week later: { "id": "…", "version": 2, "scope": "occurrence",',
    '"occurrenceDate": "2027-01-05", "start": "2027-01-12T09:00", "end": "2027-01-12T10:00" }.',
    "Local times are read in `timeZone`, else in the zone of the event.",
    "`notes` replaces the whole text: read it with get_event before.",
    "Give a new `start` together with `end`. With scope series, `start` and `end` are those of",
    "the first occurrence: to change the time of all, send the first day of the series with the",
    "new time. Another day is refused without `moveSeries`: get_event shows the first day.",
    "If the event was changed since that version, nothing is written and the answer shows",
    "its present state. To remove a whole event or series, use move_to_trash.",
  ].join(" "),
  input: updateInput,
  output: z.object({
    event: eventSchema.describe("The event or the series, at its new version."),
    occurrence: eventSchema
      .nullable()
      .optional()
      .describe("With scope occurrence. Null if it is cancelled."),
    changed: z.boolean(),
    timeZone: z.string().describe("The time zone of the user, of all times."),
  }),
  destructive: true,
  // The version of the first call is old by the second one.
  idempotent: true,
  async run(author, input) {
    const { id, version, scope, cancel, dropChangedOccurrences: dropExceptions } = input;
    const zone = await userZone(author);
    // The scope is checked against the event of this version, and only that one is written.
    const event = unwrap(await getEvent(author, id), { notFound }).value;
    if (event.version !== version) throw changedSince(event, zone);
    const refused = refusedScope(event, input);
    if (refused) throw new ToolError(refused);

    const given = Object.fromEntries(
      changes.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]]])),
    ) as Partial<Record<(typeof changes)[number], string>>;
    const date = input.occurrenceDate!;
    const present = scope === "occurrence" ? occurrenceOn(event, date, zone) : event;
    if (cancel && Object.keys(given).length > 0) {
      throw new ToolError("cancel takes no other changes. Leave them out.");
    }
    if (!present && !cancel) {
      throw new ToolError("This occurrence is cancelled. Only the user can bring it back.");
    }
    const alone = present && refusedStartAlone(given, present, zone);
    if (alone) throw new ToolError(alone);
    // The service reads local times in the zone that the event or occurrence has.
    const times = localTimes(given, knownZone(present?.timezone ?? zone, zone));

    const expected = { expectedVersion: version };
    const result =
      scope !== "occurrence"
        ? await updateEvent(author, id, {
            ...times,
            recurrenceRule: input.recurrenceRule,
            dropExceptions,
            keepDays: !input.moveSeries,
            ...expected,
          })
        : cancel
          ? await cancelOccurrence(author, id, date, expected)
          : await updateOccurrence(author, id, date, { ...times, ...expected });
    if (result.status === "conflict") throw changedSince(result.current, zone);
    if (result.status === "invalid" && result.reason === "series_days_change") {
      throw new ToolError(refusedDays(event, times, zone));
    }
    if (result.status === "invalid" && result.reason === "exceptions_without_occurrence") {
      const first = seriesStart(inKnownZones(event, zone));
      const moved = times.startDate ?? times.start?.slice(0, 10);
      if (moved && moved !== first) {
        throw new ToolError(
          `${explain(result)} The series would also start on ${moved} instead of ${first}.`,
        );
      }
    }
    const { value, changeId } = unwrap(result, { notFound });
    const one = scope === "occurrence" ? occurrenceOn(value, date, zone) : undefined;
    return {
      event: view(value, zone),
      ...(one !== undefined && { occurrence: one && view(one, zone) }),
      changed: !!changeId,
      timeZone: zone,
    };
  },
});

const complete = defineTool({
  name: "complete_event",
  scope: "read_write",
  title: "Complete or reopen event",
  description: [
    "Marks an event in the calendar as done, or opens it again with `completed`: false.",
    "It stays in the calendar either way. Of a repeating event only one occurrence is marked:",
    "give its `occurrenceDate` from list_events. A whole series cannot be completed.",
    "Marking what is marked so already changes nothing.",
    "For a task or a time block of a task use complete_task instead.",
    'Example: { "id": "…", "occurrenceDate": "2027-01-05" }.',
  ].join(" "),
  input: z.strictObject({
    id: eventId,
    occurrenceDate: occurrenceDate.optional(),
    completed: z.boolean().default(true).describe("false opens it again."),
    version: z
      .int()
      .min(1)
      .optional()
      .describe("If given, nothing is written when the event was changed since."),
  }),
  output: z.object({
    event: eventSchema.describe("The event or the series, at its present version."),
    occurrence: eventSchema.optional().describe("Of a series: the one that was marked."),
    changed: z.boolean().describe("False: it was so already."),
    timeZone: z.string().describe("The time zone of the user, of all times."),
  }),
  idempotent: true,
  async run(author, { id, occurrenceDate: date, completed, version }) {
    const zone = await userZone(author);
    const event = unwrap(await getEvent(author, id), { notFound }).value;
    if (event.recurrenceRule && date === undefined) {
      throw new ToolError(
        "This event repeats. Give the occurrenceDate of the occurrence, from list_events. " +
          "A whole series cannot be completed.",
      );
    }
    if (!event.recurrenceRule && date !== undefined) {
      throw new ToolError("This event does not repeat. Leave occurrenceDate out.");
    }
    if (date !== undefined && !occurrenceOn(event, date, zone)) {
      throw new ToolError(
        "This occurrence is cancelled, so it cannot be completed or reopened. " +
          "Only the user can bring it back.",
      );
    }
    const expected = { expectedVersion: version };
    const result =
      date === undefined
        ? await (completed ? completeEvent : reopenEvent)(author, id, expected)
        : await (completed ? completeOccurrence : reopenOccurrence)(author, id, date, expected);
    if (result.status === "conflict") throw conflictError(view(result.current, zone));
    const { value, changeId } = unwrap(result, { notFound });
    const one = date === undefined ? null : occurrenceOn(value, date, zone);
    return {
      event: view(value, zone),
      ...(one && { occurrence: view(one, zone) }),
      changed: !!changeId,
      timeZone: zone,
    };
  },
});

export const eventTools = [get, create, update, complete];

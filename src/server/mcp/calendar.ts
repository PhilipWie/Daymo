// The tools that read the calendar.
import { z } from "zod";

import { instantOf } from "../../lib/due-date";
import type { PlainDate } from "../../lib/format";
import { defaultTimeZone, isoWithOffset, parseTimeZone } from "../../lib/time-zone";
import type { Author } from "../services/actor";
import { listEvents, type ListedEvent } from "../services/events";
import { findFreeSlots, maxSlotDays, maxSlotMinutes, weekdays } from "../services/free-slots";
import { listBlocks, type ListedBlock } from "../services/time-blocks";
import { readTimeZone } from "../services/user-settings";

import { pageInfo, pageInput, pageOutput, paginate } from "./pages";
import { unwrap } from "./results";
import { defineTool } from "./tool";

const NOTES_LENGTH = 200;
const NAMED_PER_DAY = 10;

const date = (what: string) => z.string().max(10).describe(`${what}, as YYYY-MM-DD.`);

/** The zone of the user. A stored name that is unknown here means the default. */
export const userZone = async (author: Author) =>
  parseTimeZone(await readTimeZone(author)) ?? defaultTimeZone;

export const entrySchema = z.object({
  kind: z.enum(["event", "time_block"]),
  id: z.string().describe("Of the event or of the block. Occurrences of a series share it."),
  title: z.string().describe("Of a block, that of its task."),
  allDay: z.boolean(),
  start: z.string().describe("ISO 8601 with offset. Of an all-day event, its first date."),
  end: z.string().describe("ISO 8601 with offset. Of an all-day event, its last date."),
  version: z.int().describe("Counts the changes of the event or of the block."),
  repeats: z.boolean().optional().describe("Of an event: it belongs to a series."),
  occurrenceDate: z
    .string()
    .optional()
    .describe("Of a series: the date that names this occurrence, also if it was moved."),
  changed: z.boolean().optional().describe("Of a series: this occurrence differs from it."),
  completed: z
    .boolean()
    .optional()
    .describe(
      "Of an event: it is marked as done. Of a series, that of this occurrence, and always " +
        "false for the series as a whole.",
    ),
  taskId: z.string().optional().describe("Of a time block."),
  taskCompleted: z.boolean().optional().describe("Of a time block."),
});

export type Entry = z.input<typeof entrySchema>;

/** Cut by characters, not in the middle of one. */
export function shortened(notes: string) {
  if (!notes) return;
  const characters = [...notes.slice(0, 2 * NOTES_LENGTH + 2)];
  const cut = characters.length > NOTES_LENGTH;
  return {
    notes: cut ? `${characters.slice(0, NOTES_LENGTH).join("")}…` : notes,
    notesTruncated: cut,
  };
}

type EventShown = Pick<
  ListedEvent,
  "id" | "title" | "allDay" | "startsAt" | "endsAt" | "startDate" | "endDate" | "version"
> &
  Pick<ListedEvent, "recurrenceRule" | "completedAt"> &
  Partial<Pick<ListedEvent, "occurrenceDate" | "changed">>;

/** An event, or one occurrence of a series, without its notes. */
export const eventEntry = (event: EventShown, timeZone: string) =>
  ({
    kind: "event",
    id: event.id,
    title: event.title,
    allDay: event.allDay,
    start: event.allDay ? event.startDate! : isoWithOffset(event.startsAt!, timeZone),
    end: event.allDay ? event.endDate! : isoWithOffset(event.endsAt!, timeZone),
    version: event.version,
    completed: !!event.completedAt,
    repeats: !!event.recurrenceRule,
    ...(event.occurrenceDate && {
      occurrenceDate: event.occurrenceDate,
      changed: event.changed,
    }),
  }) satisfies Entry;

export const blockEntry = (
  block: Pick<
    ListedBlock,
    "id" | "title" | "startsAt" | "endsAt" | "version" | "taskId" | "completed"
  >,
  timeZone: string,
) =>
  ({
    kind: "time_block",
    id: block.id,
    title: block.title,
    allDay: false,
    start: isoWithOffset(block.startsAt, timeZone),
    end: isoWithOffset(block.endsAt, timeZone),
    version: block.version,
    taskId: block.taskId,
    taskCompleted: block.completed,
  }) satisfies Entry;

/**
 * Events and time blocks of these days, as the calendar shows them, in order of
 * time. Each is written only when asked, as a range can hold thousands.
 */
export async function readEntries(
  author: Author,
  from: PlainDate,
  to: PlainDate,
  timeZone: string,
) {
  const range = { from, to, timeZone };
  const events = unwrap(await listEvents(author, range)).value;
  const blocks = unwrap(await listBlocks(author, range)).value;
  const found = [
    ...events.map((event) => ({
      at: event.startsAt ?? instantOf(event.startDate!, "00:00", timeZone),
      notes: event.notes,
      entry: (): Entry => eventEntry(event, timeZone),
    })),
    ...blocks.map((block) => ({
      at: block.startsAt,
      notes: "",
      entry: (): Entry => blockEntry(block, timeZone),
    })),
  ];
  // Stable, so entries with the same start keep the order of their service.
  return found.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const list = defineTool({
  name: "list_events",
  scope: "read",
  title: "List events and time blocks",
  description: [
    "Lists what is in the calendar from `from` to `to`, both included, at most 100 days:",
    "events, and time blocks, which are time planned for a task. In order of their start.",
    "Use it to see what is planned, or to get the ID and `version` of an event or block",
    "before you change it. A repeating event is listed once per occurrence.",
    "Timed entries have ISO 8601 times with offset, all-day events have dates, the last",
    "one included. Everything that touches the range is listed, also if it starts before.",
    "`completed` says whether an event or occurrence is marked as done, see complete_event.",
    `Notes are cut after ${NOTES_LENGTH} characters, marked with '…' and \`notesTruncated\`.`,
    "To find free time, call find_free_slots instead of working it out from this list.",
  ].join(" "),
  input: z.strictObject({
    from: date("The first day"),
    to: date("The last day"),
    ...pageInput(50, 200),
  }),
  output: z.object({
    entries: z.array(
      entrySchema.extend({
        notes: z.string().optional(),
        notesTruncated: z.boolean().optional(),
      }),
    ),
    ...pageOutput,
    timeZone: z.string().describe("The time zone of the user, of all days and times."),
  }),
  async run(author, { from, to, ...page }) {
    const timeZone = await userZone(author);
    const found = await readEntries(author, from, to, timeZone);
    const { items, total, nextOffset } = paginate(found, page);
    return {
      entries: items.map(({ entry, notes }) => ({ ...entry(), ...shortened(notes) })),
      ...pageInfo(total, nextOffset),
      timeZone,
    };
  },
});

const freeTime = defineTool({
  name: "find_free_slots",
  scope: "read",
  title: "Find free time",
  description: [
    "Finds free time in the calendar, within the working hours of each day. Use it before",
    "you plan a task with schedule_task or an event with create_event.",
    `The range has at most ${maxSlotDays} days, \`from\` and \`to\` included.`,
    "Busy are timed events and time blocks, also blocks of completed tasks, as the",
    "calendar shows them. All-day events do not make time busy: they are named in",
    "`allDayEvents`, and you decide whether that day still fits.",
    "Days before today are left out, and today starts from now, rounded up to 5 minutes.",
    "A slot never spans two days. A free slot can be longer than `minMinutes`:",
    "plan within it, at any start.",
  ].join(" "),
  input: z.strictObject({
    from: date("The first day"),
    to: date("The last day"),
    minMinutes: z
      .int()
      .min(1)
      .max(maxSlotMinutes)
      .optional()
      .describe("Shorter free time is left out. The default is 30."),
    workStart: z.string().max(5).optional().describe("HH:MM. The default is 08:00."),
    workEnd: z
      .string()
      .max(5)
      .optional()
      .describe("HH:MM, after workStart, or 24:00. The default is 18:00."),
    weekdays: z
      .array(z.enum(weekdays))
      .max(weekdays.length)
      .optional()
      .describe("Only these days of the week. The default is all."),
    limit: z.int().min(1).max(200).default(50).describe("Slots in one answer, the first ones."),
  }),
  output: z.object({
    slots: z.array(
      z.object({
        start: z.string().describe("ISO 8601 with offset."),
        end: z.string().describe("ISO 8601 with offset."),
        minutes: z.int(),
      }),
    ),
    total: z.int().describe("All slots of the range, not only those in this answer."),
    note: z.string().optional(),
    allDayEvents: z.array(
      z.object({
        date: z.string(),
        events: z.array(z.object({ id: z.string(), title: z.string() })),
        more: z.int().optional().describe("Further ones, see list_events."),
      }),
    ),
    timeZone: z.string().describe("The time zone of the user, of all days and times."),
  }),
  async run(author, { limit, ...input }) {
    const { timeZone, slots, allDay } = unwrap(await findFreeSlots(author, input)).value;
    const shown = slots.slice(0, limit);
    return {
      slots: shown.map(({ start, end, minutes }) => ({
        start: isoWithOffset(start, timeZone),
        end: isoWithOffset(end, timeZone),
        minutes,
      })),
      total: slots.length,
      ...(slots.length > shown.length && {
        note:
          "There are more slots. Call again with a later `from`, " +
          "a larger `minMinutes` or a higher `limit`.",
      }),
      allDayEvents: allDay.map(({ date, events }) => ({
        date,
        events: events.slice(0, NAMED_PER_DAY).map(({ id, title }) => ({ id, title })),
        ...(events.length > NAMED_PER_DAY && { more: events.length - NAMED_PER_DAY }),
      })),
      timeZone,
    };
  },
});

export const calendarTools = [list, freeTime];

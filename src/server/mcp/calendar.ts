// The tools that read the calendar.
import { z } from "zod";

import { instantOf } from "../../lib/due-date";
import type { PlainDate } from "../../lib/format";
import { taskPriorities } from "../../lib/task-values";
import { defaultTimeZone, isoWithOffset, parseTimeZone } from "../../lib/time-zone";
import type { Author } from "../services/actor";
import { listCalendarTasks, type CalendarTask } from "../services/calendar";
import { findFreeSlots, maxSlotDays, maxSlotMinutes, weekdays } from "../services/free-slots";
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
  id: z.string().describe("Of the task. All dates of a repeating task share it."),
  title: z.string(),
  date: z.string().describe("YYYY-MM-DD, the day of this entry."),
  lastDate: z.string().nullable().describe("The last day of a task that takes whole days."),
  dueTime: z.string().nullable().describe("HH:MM. Null: no time, it takes the day."),
  start: z.string().optional().describe("ISO 8601 with offset, of a task with a time."),
  end: z.string().optional().describe("ISO 8601 with offset, of one with a time and a length."),
  estimateMinutes: z.int().nullable().describe("How long it takes."),
  priority: z.enum(taskPriorities),
  completed: z.boolean(),
  overdue: z.boolean().describe("Past, not ticked and still to be done."),
  repeats: z.boolean(),
  occurrenceDate: z
    .string()
    .optional()
    .describe("Of a repeating task: pass it with `id` to act on this date only."),
  project: z.object({ id: z.string(), name: z.string() }).nullable().describe("Null is the Inbox."),
  parent: z.object({ id: z.string(), title: z.string() }).optional().describe("Of a subtask."),
  version: z.int().describe("Counts the changes of the task, of all its dates."),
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

/** A task on one of its days, without its notes. */
export function calendarEntry(task: CalendarTask, timeZone: string): Entry {
  const time = task.dueTime?.slice(0, 5) ?? null;
  const start = time ? instantOf(task.date, time, timeZone) : null;
  const end =
    start && task.estimateMinutes
      ? new Date(start.getTime() + task.estimateMinutes * 60_000)
      : null;
  return {
    id: task.id,
    title: task.title,
    date: task.date,
    lastDate: task.lastDate,
    dueTime: time,
    ...(start && { start: isoWithOffset(start, timeZone) }),
    ...(end && { end: isoWithOffset(end, timeZone) }),
    estimateMinutes: task.estimateMinutes,
    priority: task.priority,
    completed: task.state === "done",
    overdue: task.overdue,
    repeats: task.repeats,
    ...(task.occurrenceDate && { occurrenceDate: task.occurrenceDate }),
    project: task.projectId ? { id: task.projectId, name: task.projectName! } : null,
    ...(task.parent && { parent: task.parent }),
    version: task.version,
  };
}

export async function readCalendar(author: Author, from: PlainDate, to: PlainDate) {
  return unwrap(await listCalendarTasks(author, { from, to })).value;
}

const list = defineTool({
  name: "list_calendar",
  scope: "read",
  title: "List the calendar",
  description: [
    "Lists every task with a day from `from` to `to`, both included, at most 100 days, by day",
    "and time, one without a time first. Appointments are tasks too.",
    "A repeating task is listed once per date, with `occurrenceDate`.",
    "Everything that touches the range is listed, also if it starts before.",
    "Use it to see what is planned, or to get the ID, `version` and `occurrenceDate` before",
    "you change something.",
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
    const found = await readCalendar(author, from, to);
    const { items, total, nextOffset } = paginate(found, page);
    return {
      entries: items.map((task) => ({
        ...calendarEntry(task, timeZone),
        ...shortened(task.notes),
      })),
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
    "you give a task a time with create_task or update_task.",
    `The range has at most ${maxSlotDays} days, \`from\` and \`to\` included.`,
    "Busy is every task with a time, for its `estimateMinutes`, or for 30 minutes without.",
    "Tasks without a time, also those that take several days, make no time busy: they are",
    "named in `wholeDayTasks`, and you decide whether that day still fits.",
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
    wholeDayTasks: z.array(
      z.object({
        date: z.string(),
        tasks: z.array(z.object({ id: z.string(), title: z.string() })),
        more: z.int().optional().describe("Further ones, see list_calendar."),
      }),
    ),
    timeZone: z.string().describe("The time zone of the user, of all days and times."),
  }),
  async run(author, { limit, ...input }) {
    const { timeZone, slots, wholeDay } = unwrap(await findFreeSlots(author, input)).value;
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
      wholeDayTasks: wholeDay.map(({ date, tasks }) => ({
        date,
        tasks: tasks.slice(0, NAMED_PER_DAY).map(({ id, title }) => ({ id, title })),
        ...(tasks.length > NAMED_PER_DAY && { more: tasks.length - NAMED_PER_DAY }),
      })),
      timeZone,
    };
  },
});

export const calendarTools = [list, freeTime];

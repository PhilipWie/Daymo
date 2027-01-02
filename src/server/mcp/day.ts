// The overview of one day.
import { z } from "zod";

import { today } from "../../lib/due-date";
import { daySchema } from "../../lib/day-range";
import { focusSeconds } from "../../lib/focus";
import { listDueToday } from "../services/calendar";
import { getFocus, listFocus } from "../services/focus";

import { calendarEntry, entrySchema, readCalendar, userZone } from "./calendar";
import { sessionSchema, sessionView } from "./focus";
import { ToolError, unwrap } from "./results";
import { defineTool } from "./tool";

// What one answer holds. The rest is in list_calendar and search_tasks.
const MAX_ENTRIES = 100;
const MAX_OPEN = 50;
const MAX_DONE = 30;

const overview = defineTool({
  name: "get_day_overview",
  scope: "read",
  title: "Get the overview of a day",
  description: [
    "The day of the user at a glance. Use it first to plan or review a day.",
    "`entries` are all tasks that have this day, appointments included, as list_calendar",
    "lists them. `focus` is the focused time of the day.",
    "Without `date` it is today, and then `openTasks` holds what is to be done: the open",
    "tasks that are due by today, also overdue ones, and of a repeating task its last missed",
    "date and the one of today. `completedTasks` are those completed today, and `focus` has",
    "the running or paused timer. A session whose time is up is completed at its planned end",
    "by this call, as in the app.",
    "For another date there are only `entries` and the focused time.",
    "The entries come without notes, see get_task.",
    "For free time call find_free_slots; for more tasks search_tasks.",
  ].join(" "),
  input: z.strictObject({
    date: z.string().max(10).optional().describe("YYYY-MM-DD. The default is today."),
  }),
  output: z.object({
    date: z.string().describe("YYYY-MM-DD"),
    isToday: z.boolean(),
    entries: z.array(entrySchema),
    openTasks: z.array(entrySchema).optional(),
    completedTasks: z.array(entrySchema).optional(),
    totals: z
      .object({
        entries: z.int(),
        openTasks: z.int().optional(),
        completedTasks: z.int().optional(),
      })
      .describe("Also counts what is not in the lists."),
    note: z.string().optional().describe("How to get the rest."),
    focus: z.object({
      seconds: z.int().describe("Of completed focus sessions, without pauses."),
      session: sessionSchema.nullable().optional().describe("Only for today."),
    }),
    timeZone: z.string().describe("The time zone of the user, of all days and times."),
  }),
  async run(author, input) {
    if (input.date !== undefined && !daySchema.safeParse(input.date).success) {
      throw new ToolError("Invalid input. Check: date.");
    }
    const timeZone = await userZone(author);
    const now = new Date();
    const current = today(now, timeZone);
    const date = input.date ?? current;
    const isToday = date === current;

    // First, as it completes a session whose time is up.
    const timer = isToday ? unwrap(await getFocus(author)).value : undefined;
    const sessions = unwrap(await listFocus(author, { date })).value;
    const entries = await readCalendar(author, date, date);
    const found = isToday ? unwrap(await listDueToday(author, undefined, now)).value : undefined;
    const view = (task: (typeof entries)[number]) => calendarEntry(task, timeZone);
    const cut =
      entries.length > MAX_ENTRIES ||
      (found && (found.due.length > MAX_OPEN || found.completed.length > MAX_DONE));

    return {
      date,
      isToday,
      entries: entries.slice(0, MAX_ENTRIES).map(view),
      openTasks: found?.due.slice(0, MAX_OPEN).map(view),
      completedTasks: found?.completed.slice(0, MAX_DONE).map(view),
      totals: {
        entries: entries.length,
        openTasks: found?.due.length,
        completedTasks: found?.completed.length,
      },
      ...(cut && {
        note:
          `Not everything is here. Call list_calendar with \`from\` and \`to\` = ${date} for ` +
          `all entries, or search_tasks with \`dueTo\` = ${date} for all that is to be done.`,
      }),
      focus: {
        seconds: focusSeconds(sessions),
        ...(timer && {
          session: timer.session && sessionView(timer.session, timer.now, timeZone),
        }),
      },
      timeZone,
    };
  },
});

export const dayTools = [overview];

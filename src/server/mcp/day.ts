// The overview of one day.
import { z } from "zod";

import { isOverdue, today } from "../../lib/due-date";
import { occurrenceDateSchema } from "../../lib/event-input";
import { focusSeconds } from "../../lib/focus";
import type { PlainDate } from "../../lib/format";
import { taskPriorities, taskStatuses } from "../../lib/task-values";
import { todayRows } from "../../lib/today";
import type { Author } from "../services/actor";
import { getFocus, listFocus } from "../services/focus";
import { listProjects } from "../services/projects";
import type { Task } from "../services/records";
import { listDueTasks, listToday } from "../services/tasks";
import { listBlocks, plannedTimes, type PlannedTime } from "../services/time-blocks";

import { entrySchema, readEntries, userZone } from "./calendar";
import { sessionSchema, sessionView } from "./focus";
import { ToolError, unwrap } from "./results";
import { defineTool } from "./tool";

// What one answer holds. The rest is in list_events and search_tasks.
const MAX_ENTRIES = 100;
const MAX_OPEN = 50;
const MAX_DONE = 30;
const MAX_SUBTASKS = 20;

const named = z.object({ id: z.string(), name: z.string() });
const subtaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(taskStatuses),
  dueDate: z.string().nullable(),
});
const taskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(taskStatuses),
  priority: z.enum(taskPriorities),
  dueDate: z.string().nullable().describe("YYYY-MM-DD"),
  dueTime: z.string().nullable().describe("HH:MM"),
  overdue: z.boolean(),
  project: named.nullable().describe("Null is the Inbox."),
  parent: z.object({ id: z.string(), title: z.string() }).optional().describe("Of a subtask."),
  subtasks: z.array(subtaskSchema).optional(),
  version: z.int().describe("Counts the changes of the task."),
});

type Shown = Pick<Task, "id" | "title" | "priority" | "version" | "projectId" | "dueDate"> & {
  dueTime: string | null;
  status: Task["status"];
  parent?: { id: string; title: string };
  subtasks?: z.input<typeof subtaskSchema>[];
};

/** The open and completed tasks that the Today view lists, in its order. */
async function tasksOfToday(author: Author, date: PlainDate, timeZone: string, now: Date) {
  const list = unwrap(await listToday(author, { now })).value;
  const blocks = unwrap(await listBlocks(author, { from: date, to: date, timeZone })).value;
  const ids = [...list.open, ...list.completed, ...list.subtasks].map((task) => task.id);
  const planned: Record<string, PlannedTime> = unwrap(
    await plannedTimes(author, { taskIds: ids, now }),
  ).value;

  // The form that the view has, for the same function to say what is listed.
  const view = (task: Task): View => {
    const next = planned[task.id];
    return {
      ...task,
      dueTime: task.dueTime?.slice(0, 5) ?? null,
      createdAt: task.createdAt.toISOString(),
      completedAt: task.completedAt?.toISOString(),
      planned: next && {
        ...next,
        startsAt: next.startsAt.toISOString(),
        endsAt: next.endsAt.toISOString(),
      },
      subtasks: list.subtasks.filter((subtask) => subtask.parentId === task.id).map(view),
    };
  };
  const rows = todayRows(
    { open: list.open.map(view), completed: list.completed.map(view) },
    blocks.map((block) => ({
      ...block,
      startsAt: block.startsAt.toISOString(),
      endsAt: block.endsAt.toISOString(),
    })),
    { now, timeZone },
  );
  const shown = ({ task, parent }: (typeof rows.open)[number]): Shown => ({
    ...task,
    parent: parent && { id: parent.id, title: parent.title },
    subtasks: task.subtasks.length
      ? task.subtasks
          .slice(0, MAX_SUBTASKS)
          .map(({ id, title, status, dueDate }) => ({ id, title, status, dueDate }))
      : undefined,
  });
  return { open: rows.open.map(shown), done: rows.done.map(shown), more: list.more };
}

type View = Omit<Task, "createdAt" | "completedAt"> & {
  createdAt: string;
  completedAt?: string;
  planned?: { blockId: string; startsAt: string; endsAt: string; version: number; more: number };
  subtasks: View[];
};

const overview = defineTool({
  name: "get_day_overview",
  scope: "read",
  title: "Get the overview of a day",
  description: [
    "The day of the user at a glance. Use it first to plan or review a day.",
    "Without `date` it is today, with the same content as the Today view of the app:",
    "`entries` are the events and time blocks (time planned for a task) in order of time,",
    "`openTasks` the open tasks that are overdue, due today or planned today,",
    "`completedTasks` those completed today, and `focus` the focused time so far and the",
    "running or paused timer.",
    "For another date `openTasks` holds only the open tasks and subtasks that are due on",
    "that day, not overdue or planned ones, there are no `completedTasks` and no timer,",
    "and `focus` is the time of the sessions that started on that day.",
    "For free time call find_free_slots, then schedule_task; for more tasks search_tasks.",
  ].join(" "),
  input: z.strictObject({
    date: z.string().max(10).optional().describe("YYYY-MM-DD. The default is today."),
  }),
  output: z.object({
    date: z.string().describe("YYYY-MM-DD"),
    isToday: z.boolean(),
    entries: z.array(entrySchema),
    openTasks: z.array(taskSchema),
    completedTasks: z.array(taskSchema).optional(),
    totals: z
      .object({ entries: z.int(), openTasks: z.int(), completedTasks: z.int().optional() })
      .describe("All of them, also those that did not fit."),
    note: z.string().optional().describe("How to get the rest."),
    focus: z.object({
      seconds: z.int().describe("Of completed focus sessions, without pauses."),
      session: sessionSchema.nullable().optional().describe("Only for today."),
    }),
    timeZone: z.string().describe("The time zone of the user, of all days and times."),
  }),
  async run(author, input) {
    if (input.date !== undefined && !occurrenceDateSchema.safeParse(input.date).success) {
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
    const entries = (await readEntries(author, date, date, timeZone)).map(({ entry }) => entry);
    const found: { open: Shown[]; done?: Shown[]; more?: boolean } = isToday
      ? await tasksOfToday(author, date, timeZone, now)
      : {
          open: unwrap(await listDueTasks(author, { from: date, to: date })).value.map((task) => ({
            ...task,
            dueTime: task.dueTime?.slice(0, 5) ?? null,
            status: "open" as const,
          })),
        };

    const projects = new Map(
      unwrap(await listProjects(author, { includeArchived: true })).value.map(({ id, name }) => [
        id,
        { id, name },
      ]),
    );
    const task = (shown: Shown) => ({
      ...shown,
      overdue: shown.status === "open" && isOverdue(shown, now, timeZone),
      project: (shown.projectId && projects.get(shown.projectId)) || null,
    });
    const cut =
      entries.length > MAX_ENTRIES ||
      found.open.length > MAX_OPEN ||
      (found.done?.length ?? 0) > MAX_DONE ||
      !!found.more;

    return {
      date,
      isToday,
      entries: entries.slice(0, MAX_ENTRIES),
      openTasks: found.open.slice(0, MAX_OPEN).map(task),
      completedTasks: found.done?.slice(0, MAX_DONE).map(task),
      totals: {
        entries: entries.length,
        openTasks: found.open.length,
        completedTasks: found.done?.length,
      },
      ...(cut && {
        note:
          "Not everything fits. Call list_events with this date as `from` and `to` for all " +
          "entries, and search_tasks with `dueTo` or `status` for more tasks.",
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

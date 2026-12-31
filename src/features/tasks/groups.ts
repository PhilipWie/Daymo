// The groups of the list of all tasks. Pure functions.
import type { PlainDate } from "@/lib/format";
import { taskPriorities } from "@/lib/task-values";

import type { TaskView } from "./types";

export const dueGroups = ["today", "upcoming", "none"] as const;
export type DueGroup = (typeof dueGroups)[number];

/** `all` shows every group. */
export const taskFilters = ["all", ...dueGroups] as const;
export type TaskFilter = (typeof taskFilters)[number];

/** The filter that the address names. */
export const toFilter = (value: string | null): TaskFilter =>
  taskFilters.find((filter) => filter === value) ?? "all";

/** `today` is the date in the time zone of the user. It includes what is overdue. */
const groupOf = (task: TaskView, today: PlainDate): DueGroup =>
  task.dueDate === null ? "none" : task.dueDate <= today ? "today" : "upcoming";

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Due date, time (without one last), priority (high first), creation. */
const byDue = (a: TaskView, b: TaskView) =>
  compare(a.dueDate ?? "", b.dueDate ?? "") ||
  compare(a.dueTime ?? "99", b.dueTime ?? "99") ||
  taskPriorities.indexOf(b.priority) - taskPriorities.indexOf(a.priority) ||
  compare(a.createdAt, b.createdAt) ||
  compare(a.id, b.id);

/** The groups that have tasks, in their order and with their tasks in order. */
export function groupTasks(
  tasks: TaskView[],
  today: PlainDate,
): { group: DueGroup; tasks: TaskView[] }[] {
  return dueGroups
    .map((group) => ({
      group,
      tasks: tasks.filter((task) => groupOf(task, today) === group).sort(byDue),
    }))
    .filter(({ tasks }) => tasks.length > 0);
}

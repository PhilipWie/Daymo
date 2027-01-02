// A task on another of its days. Pure functions.
import { addDays, daysBetween } from "@/lib/recurrence/dates";

import type { TaskView } from "./types";

/** With this day. A task over several days keeps their number. */
export function onDate<T extends Pick<TaskView, "dueDate" | "lastDate">>(task: T, date: string): T {
  const { dueDate, lastDate } = task;
  if (!lastDate || !dueDate) return { ...task, dueDate: date };
  return { ...task, dueDate: date, lastDate: addDays(lastDate, daysBetween(dueDate, date)) };
}

/** One date of a series, for the views and the form of that date. */
export const asDate = (task: TaskView, date: string): TaskView => ({
  ...onDate(task, date),
  occurrenceDate: date,
});

/** What tells the row of one date of a series from the other ones. */
export const rowId = ({ id, occurrenceDate }: Pick<TaskView, "id" | "occurrenceDate">) =>
  occurrenceDate ? `${id}@${occurrenceDate}` : id;

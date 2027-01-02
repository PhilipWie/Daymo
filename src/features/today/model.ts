// The rows of the list of today, and their order. Pure functions. Which tasks
// can belong to today says the server, see `listToday`.
import { asDate } from "@/features/tasks/dates";
import type { TaskView } from "@/features/tasks/types";
import { instantOf, isOverdue, today } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { taskPriorities } from "@/lib/task-values";

export type TodayRow = {
  /** Of a series, one of its dates. */
  task: TaskView;
  /** Of a subtask that is listed by itself. */
  parent?: TaskView;
};

type Settings = { now: Date; timeZone: string };

/** One series is one task, with a row for each of its dates that is due. */
const datesOf = (task: TaskView): TaskView[] =>
  task.recurrenceRule && task.status === "open" && task.dueDate
    ? (task.dueDates ?? [task.dueDate]).map((date) => asDate(task, date))
    : [task];

/** Without a time it was completed just now, and the server has not said so yet. */
const doneToday = ({ completedAt }: TaskView, { now, timeZone }: Settings) =>
  !completedAt || today(new Date(completedAt), timeZone) === today(now, timeZone);

/** Overdue ones first, then those without a time, then the rest by time. */
function place({ task }: TodayRow, { now, timeZone }: Settings): [number, number] {
  const due = () => instantOf(task.dueDate!, task.dueTime ?? "00:00", timeZone).getTime();
  if (isOverdue(task, now, timeZone)) return [0, due()];
  if (task.dueTime && task.dueDate === today(now, timeZone)) return [2, due()];
  return [1, 0];
}

/** The list has no rows that can be expanded, so a due subtask has its own. */
export function todayRows(
  list: { open: TaskView[]; completed: TaskView[] },
  settings: Settings,
): { open: TodayRow[]; done: TodayRow[] } {
  const day = today(settings.now, settings.timeZone);
  const due = ({ dueDate }: TaskView) => dueDate !== null && dueDate <= day;
  const open: TodayRow[] = [];
  const done: TodayRow[] = [];
  for (const task of [...list.open, ...list.completed]) {
    if (task.status === "completed") {
      if (doneToday(task, settings)) done.push({ task });
    } else {
      // A series says its dates, and one with none is listed for a subtask only.
      open.push(...datesOf(task).filter(due).map((row) => ({ task: row })));
    }
    for (const subtask of task.subtasks) {
      const row = { task: subtask, parent: task };
      if (subtask.status === "open") {
        if (due(subtask)) open.push(row);
      } else if (doneToday(subtask, settings)) done.push(row);
    }
  }

  const rank = ({ task }: TodayRow) => taskPriorities.indexOf(task.priority);
  open.sort((a, b) => {
    const [group, time] = place(a, settings);
    const [other, later] = place(b, settings);
    return (
      group - other ||
      time - later ||
      rank(b) - rank(a) ||
      a.task.createdAt.localeCompare(b.task.createdAt)
    );
  });
  return { open, done };
}

/** What a row says of its day and time, and whether it is overdue. */
export function dueOf(task: TaskView, { now, timeZone }: Settings) {
  const day: PlainDate = today(now, timeZone);
  const overdue = isOverdue(task, now, timeZone);
  return {
    overdue,
    /** The date that an overdue task was due, if that was before today. */
    since: overdue && task.dueDate! < day ? task.dueDate! : undefined,
    /** A point in time, today. */
    at:
      task.dueTime && task.dueDate === day
        ? instantOf(day, task.dueTime, timeZone).getTime()
        : undefined,
  };
}

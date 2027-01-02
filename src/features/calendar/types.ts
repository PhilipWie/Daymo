// The calendar as the browser gets it: tasks on their days, and how one is drawn.
// Points in time are ISO 8601 strings.
import { instantOf } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import type { CalendarTask, UnplannedTask } from "@/server/services/calendar";

export type CalendarView = "day" | "3days" | "week" | "month";

export type { UnplannedTask };

export type TaskEntry = CalendarTask & {
  /** Its change has not been answered by the server yet. */
  pending?: boolean;
};

/** The days from `from` to `to`, both included, in the zone of the user. */
export type CalendarSnapshot = {
  readAt: number;
  from: PlainDate;
  to: PlainDate;
  timeZone: string;
  tasks: TaskEntry[];
  /** There are too many tasks in these days to show any. */
  tooMany?: true;
  /** The open tasks without a time, and how many there are. */
  unplanned?: { tasks: UnplannedTask[]; total: number };
};

type Base = {
  id: string;
  title: string;
  version: number;
  /** The date in the series, for one date of a repeating task. */
  occurrenceDate: PlainDate | null;
  completed: boolean;
  pending?: boolean;
  task: TaskEntry;
};

export type TimedEntry = Base & {
  allDay: false;
  startsAt: string;
  endsAt: string;
  startDate: null;
  endDate: null;
};
export type AllDayEntry = Base & {
  allDay: true;
  startsAt: null;
  endsAt: null;
  startDate: PlainDate;
  /** The last day, inclusive. */
  endDate: PlainDate;
};
export type EntryView = TimedEntry | AllDayEntry;

/** The dates of a series share its ID, so this tells them apart. */
export const entryKey = ({ id, occurrenceDate }: Pick<EntryView, "id" | "occurrenceDate">) =>
  occurrenceDate ? `${id}@${occurrenceDate}` : id;

/** How long a task with a time and without a length is drawn. */
export const defaultMinutes = 30;

/** A task as it is drawn: at its time, else over its whole days. */
export function entryOf(task: TaskEntry, timeZone: string): EntryView {
  const { id, title, version, occurrenceDate, pending, date } = task;
  const completed = task.state === "done";
  const base = { id, title, version, occurrenceDate, completed, pending, task };
  if (!task.dueTime) {
    const endDate = task.lastDate ?? date;
    return { ...base, allDay: true, startsAt: null, endsAt: null, startDate: date, endDate };
  }
  const start = instantOf(date, task.dueTime, timeZone);
  const end = start.getTime() + (task.estimateMinutes || defaultMinutes) * 60_000;
  return {
    ...base,
    allDay: false,
    startsAt: start.toISOString(),
    endsAt: new Date(end).toISOString(),
    startDate: null,
    endDate: null,
  };
}

// Invented entries for the tests of the calendar.
import { instantOf } from "@/lib/due-date";
import { localTimeAt } from "@/lib/time-zone";

import type { AllDayEntry, TaskEntry, TimedEntry } from "./types";

const base = (id: string) => ({
  id,
  title: id,
  version: 1,
  occurrenceDate: null,
  completed: false,
});

/** A task as the server lists it, open and without a project. */
export function task(id: string, date: string, more: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id,
    title: id,
    notes: "",
    priority: "none",
    version: 1,
    projectId: null,
    projectName: null,
    projectColor: null,
    parent: null,
    date,
    lastDate: null,
    dueTime: null,
    estimateMinutes: null,
    state: "open",
    overdue: false,
    repeats: false,
    occurrenceDate: null,
    seriesId: null,
    ...more,
  };
}

/** From and to are `YYYY-MM-DDTHH:MM` in `zone`, or instants with `Z`. */
export function timed(id: string, from: string, to: string, zone = "Europe/Berlin"): TimedEntry {
  const instant = (value: string) =>
    value.endsWith("Z")
      ? new Date(value).toISOString()
      : instantOf(value.slice(0, 10), value.slice(11), zone).toISOString();
  const startsAt = instant(from);
  const endsAt = instant(to);
  const local = localTimeAt(new Date(startsAt), zone);
  return {
    ...base(id),
    allDay: false,
    startsAt,
    endsAt,
    startDate: null,
    endDate: null,
    task: task(id, local.slice(0, 10), {
      dueTime: `${local.slice(11)}:00`,
      estimateMinutes: (Date.parse(endsAt) - Date.parse(startsAt)) / 60_000,
    }),
  };
}

export function allDay(id: string, startDate: string, endDate = startDate): AllDayEntry {
  return {
    ...base(id),
    allDay: true,
    startsAt: null,
    endsAt: null,
    startDate,
    endDate,
    task: task(id, startDate, { lastDate: endDate === startDate ? null : endDate }),
  };
}

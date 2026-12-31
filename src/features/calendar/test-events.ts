// Invented events for the tests of the calendar.
import { instantOf } from "@/lib/due-date";

import type { AllDayEventView, DueTaskView, TimedEventView } from "./types";

const base = (id: string) => ({ id, title: id, notes: "", version: 1 });

/** From and to are `YYYY-MM-DDTHH:MM` in `zone`, or instants with `Z`. */
export function timed(id: string, from: string, to: string, zone = "Europe/Berlin"): TimedEventView {
  const instant = (value: string) =>
    value.endsWith("Z")
      ? new Date(value).toISOString()
      : instantOf(value.slice(0, 10), value.slice(11), zone).toISOString();
  return {
    ...base(id),
    allDay: false,
    startsAt: instant(from),
    endsAt: instant(to),
    timezone: zone,
    startDate: null,
    endDate: null,
  };
}

export function allDay(id: string, startDate: string, endDate = startDate): AllDayEventView {
  return {
    ...base(id),
    allDay: true,
    startsAt: null,
    endsAt: null,
    timezone: null,
    startDate,
    endDate,
  };
}

export function dueTask(id: string, dueDate: string, dueTime: string | null = null): DueTaskView {
  return {
    id,
    title: id,
    dueDate,
    dueTime,
    projectId: null,
    projectName: null,
    projectColor: null,
    priority: "none",
    version: 1,
  };
}

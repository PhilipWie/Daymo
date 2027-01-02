// Invented events for the tests of the calendar.
import { instantOf } from "@/lib/due-date";

import type { AllDayEventView, DueTaskView, TimedEventView } from "./types";

const base = (id: string) => ({
  id,
  title: id,
  notes: "",
  version: 1,
  occurrenceDate: null,
  changed: false,
  completed: false,
});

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

/** With the time as the server says it, `HH:MM:SS`. */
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
    estimateMinutes: null,
    completed: false,
    repeats: false,
  };
}

/** The occurrence on the day of `event`, and its series, which starts a week earlier. */
export function occurrence(event: TimedEventView, changed = false) {
  const date = event.startsAt.slice(0, 10);
  const earlier = (instant: string) => new Date(Date.parse(instant) - 7 * 86_400_000).toISOString();
  const series: TimedEventView = {
    ...event,
    startsAt: earlier(event.startsAt),
    endsAt: earlier(event.endsAt),
    recurrenceRule: "FREQ=WEEKLY",
  };
  return { event: { ...event, occurrenceDate: date, changed }, series };
}

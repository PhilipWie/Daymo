// The calendar as the browser gets it. Points in time are ISO 8601 strings.
import type { PlainDate } from "@/lib/format";
import type { ChangedVersion } from "@/server/services/history";
import type { CalendarEvent } from "@/server/services/records";
import type { InvalidReason } from "@/server/services/results";
import type { DueTask } from "@/server/services/tasks";

export type CalendarView = "day" | "week" | "month";

type EventBase = {
  id: string;
  title: string;
  notes: string;
  version: number;
  /** New, and the server has not answered yet. */
  pending?: boolean;
};

export type TimedEventView = EventBase & {
  allDay: false;
  startsAt: string;
  endsAt: string;
  /** The zone that the event was written in, not the one it is shown in. */
  timezone: string;
  startDate: null;
  endDate: null;
};
export type AllDayEventView = EventBase & {
  allDay: true;
  startsAt: null;
  endsAt: null;
  timezone: null;
  startDate: PlainDate;
  /** The last day, inclusive. */
  endDate: PlainDate;
};
export type EventView = TimedEventView | AllDayEventView;

export type DueTaskView = DueTask;

/** The days from `from` to `to`, both included, in the zone of the user. */
export type CalendarSnapshot = {
  readAt: number;
  from: PlainDate;
  to: PlainDate;
  timeZone: string;
  events: EventView[];
  tasks: DueTaskView[];
};

export function toEventView(event: Omit<CalendarEvent, "exceptions">): EventView {
  const { id, title, notes, version } = event;
  const base = { id, title, notes, version };
  // The database makes sure that the fields of the form are there.
  return event.allDay
    ? {
        ...base,
        allDay: true,
        startsAt: null,
        endsAt: null,
        timezone: null,
        startDate: event.startDate!,
        endDate: event.endDate!,
      }
    : {
        ...base,
        allDay: false,
        startsAt: event.startsAt!.toISOString(),
        endsAt: event.endsAt!.toISOString(),
        timezone: event.timezone!,
        startDate: null,
        endDate: null,
      };
}

/** What a create or an update says, as the service takes it. */
export type EventInput = {
  title?: string;
  notes?: string;
  start?: string;
  end?: string;
  timeZone?: string;
  startDate?: PlainDate;
  endDate?: PlainDate;
};

export type EventResult =
  | {
      status: "ok";
      item: EventView;
      /** False if the server had it so already. */
      changed: boolean;
      changeId: string | null;
      versions: ChangedVersion[];
    }
  | { status: "conflict"; current: EventView }
  | { status: "invalid"; reason: InvalidReason; fields: string[] }
  | { status: "not_found" };

/** With the range that was on screen, if it could be read. */
export type EventReply = { result: EventResult; snapshot?: CalendarSnapshot };

// The calendar as the browser gets it. Points in time are ISO 8601 strings.
import type { BlockView } from "@/features/planning/types";
import type { PlainDate } from "@/lib/format";
import type { RuleProblem } from "@/lib/recurrence/rule";
import type { ChangedVersion } from "@/server/services/history";
import type { CalendarEvent } from "@/server/services/records";
import type { InvalidReason } from "@/server/services/results";
import type { DueTask } from "@/server/services/tasks";
import type { UnplannedTask } from "@/server/services/time-blocks";

export type CalendarView = "day" | "3days" | "week" | "month";

type EventBase = {
  id: string;
  title: string;
  notes: string;
  version: number;
  /** Its change has not been answered by the server yet. */
  pending?: boolean;
  /** The date in the series, for one occurrence of a repeating event. */
  occurrenceDate: PlainDate | null;
  /** The occurrence differs from its series. */
  changed: boolean;
  /** Of a series itself, always false: each occurrence has its own. */
  completed: boolean;
  /** Only of a series itself, never of its occurrences. */
  recurrenceRule?: string;
  /** A time block of a task, which the calendar shows like a timed event. */
  block?: BlockView;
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

/** Occurrences of a series share its ID, so this tells them apart. */
export const eventKey = ({ id, occurrenceDate }: Pick<EventView, "id" | "occurrenceDate">) =>
  occurrenceDate ? `${id}@${occurrenceDate}` : id;

type DueDetails = "estimateMinutes" | "completed" | "repeats";

// The details are always there from the server, not yet in what the browser
// builds itself before the answer.
export type DueTaskView = Omit<DueTask, DueDetails> &
  Partial<Pick<DueTask, DueDetails>> & {
    /** The server has not read it into a calendar yet. */
    pending?: boolean;
  };

/** The days from `from` to `to`, both included, in the zone of the user. */
export type CalendarSnapshot = {
  readAt: number;
  from: PlainDate;
  to: PlainDate;
  timeZone: string;
  /** Single events and the occurrences of repeating ones. */
  events: EventView[];
  /** What belongs to the series of the occurrences, by their ID. */
  series: Record<string, EventView>;
  /** There are too many events in these days to show any. */
  tooMany?: true;
  tasks: DueTaskView[];
  blocks?: BlockView[];
  /** The open tasks without a block in the future, and how many there are. */
  unplanned?: { tasks: UnplannedTask[]; total: number };
  /** When the next block ends, which changes what is not planned. */
  changesAt?: string;
};

export function toEventView(
  event: Omit<CalendarEvent, "exceptions" | "completions">,
): EventView {
  const { id, title, notes, version, recurrenceRule } = event;
  const own = { occurrenceDate: null, changed: false, ...(recurrenceRule && { recurrenceRule }) };
  const base = { id, title, notes, version, completed: !!event.completedAt, ...own };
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
  /** Null ends the repetition. */
  recurrenceRule?: string | null;
  /** Removes the changed occurrences that the new series no longer has. */
  dropExceptions?: boolean;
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
  /** `occurrence` is that of an action on one, or null if there is none any more. */
  | { status: "conflict"; current: EventView; occurrence?: EventView | null }
  | {
      status: "invalid";
      reason: InvalidReason;
      fields: string[];
      dates?: PlainDate[];
      problem?: RuleProblem;
    }
  | { status: "not_found" };

/** With the range that was on screen, if it could be read. */
export type EventReply = { result: EventResult; snapshot?: CalendarSnapshot };

// What the dialog of an event holds while the user types. Pure functions.
import { instantOf, isKnownTimeZone } from "@/lib/due-date";
import { eventYears } from "@/lib/event-input";
import { timedInstants } from "@/lib/event-time";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import type { RepeatFieldName } from "@/components/repeat-inputs";
import { fieldOfProblem, noRepeat, repeatFrom, ruleOf, type Repeat } from "@/lib/recurrence/repeat";
import { parseRule, type RuleProblem } from "@/lib/recurrence/rule";
import { dueDateSchema } from "@/lib/task-input";
import { localTimeAt } from "@/lib/time-zone";

import type { EventInput, EventView } from "./types";

/** The values of the form fields. A field that was cleared is an empty string. */
export type EventDraft = {
  title: string;
  notes: string;
  allDay: boolean;
  startDate: string;
  /** `HH:MM`. Kept while all day, to bring the times back. */
  startTime: string;
  /** The last day of an all-day event. */
  endDate: string;
  endTime: string;
  /** The zone of the times: that of the event, or of the user for a new one. */
  timeZone: string;
  /** Of a new or single event and of a series, never of one occurrence. */
  repeat: Repeat;
  /** The last start that was complete, while it is being typed, see `setStart`. */
  movedFrom?: { date: string; time: string };
  /** What the times were before the draft was all day. */
  timed?: Pick<EventDraft, "startTime" | "endTime" | "rolled"> & { span: number; days: number };
  /** The end is on the next day only because of its time, so that a time takes it back. */
  rolled?: boolean;
};

export type FieldName =
  | "title"
  | "notes"
  | "startDate"
  | "startTime"
  | "endDate"
  | "endTime"
  | RepeatFieldName;
export type Problem =
  | "titleMissing"
  | "endBeforeStart"
  | "invalidDate"
  | "invalidTime"
  | "ruleEndsBeforeStart"
  | `rule.${RuleProblem}`;

const usualTimes = { startTime: "09:00", endTime: "10:00" };

export function draftOf(event: EventView, userZone: string): EventDraft {
  const { title, notes } = event;
  const repeat = repeatFrom(event.recurrenceRule);
  if (event.allDay) {
    const { startDate, endDate } = event;
    const days = { startDate, endDate, ...usualTimes };
    return { title, notes, allDay: true, ...days, timeZone: userZone, repeat };
  }
  // A zone that this browser does not know cannot be edited in.
  const timeZone = isKnownTimeZone(event.timezone) ? event.timezone : userZone;
  const start = localTimeAt(new Date(event.startsAt), timeZone);
  const end = localTimeAt(new Date(event.endsAt), timeZone);
  // Ends with its day, which a time before the midnight keeps it on.
  const next = addDays(start.slice(0, 10), 1);
  const rolled = !!next && end === `${next}T00:00`;
  return {
    title,
    notes,
    allDay: false,
    startDate: start.slice(0, 10),
    startTime: start.slice(11),
    endDate: end.slice(0, 10),
    endTime: end.slice(11),
    timeZone,
    repeat,
    ...(rolled && { rolled }),
  };
}

/**
 * A day is all day, a minute of it starts `minutes` from there, else an hour,
 * and `now` is the next full hour.
 */
export type NewAt = { day: PlainDate; minute?: number; minutes?: number } | "now";

/** Local times as if they were UTC, to count with them. */
const wall = (date: string, time: string) => Date.parse(`${date}T${time}:00Z`);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const atWall = (value: number) => {
  const text = new Date(value).toISOString();
  return { date: text.slice(0, 10), time: text.slice(11, 16) };
};

export function newDraft(at: NewAt, userZone: string, now = new Date()): EventDraft {
  const empty = { title: "", notes: "", timeZone: userZone, repeat: noRepeat };
  if (at !== "now" && at.minute === undefined) {
    return { ...empty, allDay: true, startDate: at.day, endDate: at.day, ...usualTimes };
  }
  let from: number;
  if (at === "now") {
    const local = localTimeAt(now, userZone);
    from = wall(local.slice(0, 10), `${local.slice(11, 13)}:00`) + HOUR;
  } else {
    from = wall(at.day, "00:00") + at.minute! * MINUTE;
  }
  const start = atWall(from);
  const length = at !== "now" && at.minutes ? at.minutes * MINUTE : HOUR;
  const end = atWall(from + length);
  return {
    ...empty,
    allDay: false,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    ...(end.date > start.date && end.time <= start.time && { rolled: true }),
  };
}

export const isDay = (value: string) => {
  const year = Number(value.slice(0, 4));
  return (
    dueDateSchema.safeParse(value).success && year >= eventYears.first && year <= eventYears.last
  );
};
const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Changes the start and keeps the length. */
export function setStart(
  draft: EventDraft,
  start: Partial<Pick<EventDraft, "startDate" | "startTime">>,
): EventDraft {
  const next = { ...draft, ...start, movedFrom: undefined };
  const complete = (date: string, time: string) => isDay(date) && (draft.allDay || isTime(time));
  const from = complete(draft.startDate, draft.startTime)
    ? {
        date: draft.startDate,
        // While all day, the time may be cleared. The one before still counts.
        time: isTime(draft.startTime) ? draft.startTime : (draft.movedFrom?.time ?? ""),
      }
    : draft.movedFrom;
  if (!from) return next;
  if (!complete(next.startDate, next.startTime)) return { ...next, movedFrom: from };
  if (!isDay(draft.endDate)) return next;
  if (draft.allDay) {
    const endDate = addDays(draft.endDate, daysBetween(from.date, next.startDate));
    return endDate ? { ...next, endDate } : next;
  }
  if (!isTime(draft.endTime) || !isTime(from.time)) return next;
  const by = wall(next.startDate, next.startTime) - wall(from.date, from.time);
  const end = atWall(wall(draft.endDate, draft.endTime) + by);
  // An end that the start has carried over midnight was not chosen.
  const one = draft.rolled || draft.endDate === from.date;
  const rolled = one && end.date > next.startDate && end.time <= next.startTime;
  return { ...next, endDate: end.date, endTime: end.time, rolled };
}

/**
 * The days stay, without one that the event only touches by ending at midnight,
 * or by a time after it. Back to times, the earlier ones return.
 */
export function setAllDay(draft: EventDraft, allDay: boolean): EventDraft {
  // `movedFrom` stays, to keep the length of a start that is being typed.
  const next: EventDraft = { ...draft, allDay, timed: undefined, rolled: undefined };
  const { endDate, endTime, timed } = draft;
  const startDate = isDay(draft.startDate) ? draft.startDate : (draft.movedFrom?.date ?? "");
  const known = isDay(startDate) && isDay(endDate);
  if (allDay) {
    if (!known) return next;
    const touched = !!draft.rolled || endTime === "00:00";
    const before = touched && endDate > startDate ? addDays(endDate, -1)! : endDate;
    const span = daysBetween(startDate, endDate);
    const days = daysBetween(startDate, before);
    const { startTime, rolled } = draft;
    return { ...next, endDate: before, timed: { startTime, endTime, rolled, span, days } };
  }
  if (timed && known) {
    const { span, days, ...times } = timed;
    const same = daysBetween(startDate, endDate) === days;
    // Ends at the midnight after the last day, whichever that is now.
    const after = times.endTime === "00:00" && span > days;
    const end = same ? addDays(startDate, span) : after ? addDays(endDate, 1) : null;
    if (end) return { ...next, ...times, rolled: same && times.rolled, endDate: end };
  }
  const reversed = draft.startDate === endDate && endTime < draft.startTime;
  return reversed ? { ...next, ...usualTimes } : next;
}

/** What counts of a draft: hidden fields do not. */
const values = (draft: EventDraft) => {
  const { title, notes, allDay, startDate, endDate, startTime, endTime, timeZone } = draft;
  const days = [title, notes, allDay, startDate, endDate, ruleOf(draft.repeat)];
  return JSON.stringify(allDay ? days : [...days, startTime, endTime, timeZone]);
};

export const isChanged = (from: EventDraft, draft: EventDraft) => values(from) !== values(draft);

/** As the server stores it. */
export const sentDraft = (draft: EventDraft): EventDraft => ({
  ...draft,
  title: draft.title.trim(),
});

function inputOf(draft: EventDraft): Required<Pick<EventInput, "title" | "notes">> & EventInput {
  const { notes, startDate, endDate, startTime, endTime, timeZone } = draft;
  const base = { title: draft.title.trim(), notes, recurrenceRule: ruleOf(draft.repeat) };
  return draft.allDay
    ? { ...base, startDate, endDate }
    : { ...base, start: `${startDate}T${startTime}`, end: `${endDate}T${endTime}`, timeZone };
}

/**
 * The fields to send. Without `from` all of them, for a new event. Otherwise
 * those that differ from the event, or from an attempt that got no answer and
 * may have been saved. The times count as one. If they were not touched, they are
 * left out, so that they keep their instants and their zone.
 */
export function changeInput(
  from: EventDraft | null,
  draft: EventDraft,
  lost: EventDraft[] = [],
): EventInput {
  const mine = inputOf(draft);
  if (!from) {
    const { recurrenceRule, ...single } = mine;
    return recurrenceRule ? mine : single;
  }
  const others = [from, ...lost].map(inputOf);
  const differs = (field: keyof EventInput) => others.some((other) => other[field] !== mine[field]);
  // The other form, or another zone, needs both ends.
  const whole = [from, ...lost].some(
    (other) =>
      other.allDay !== draft.allDay || (!draft.allDay && other.timeZone !== draft.timeZone),
  );
  const fields = draft.allDay ? (["startDate", "endDate"] as const) : (["start", "end"] as const);
  // Both or none: one alone would be combined with whatever the server has by
  // then, after a change that failed or was taken back.
  const times = whole || fields.some(differs) ? fields : [];
  const result: EventInput = {};
  if (differs("title")) result.title = mine.title;
  if (differs("notes")) result.notes = mine.notes;
  if (differs("recurrenceRule")) result.recurrenceRule = mine.recurrenceRule;
  for (const field of times) result[field] = mine[field];
  // Local times mean nothing without their zone.
  if (!draft.allDay && times.length > 0) result.timeZone = draft.timeZone;
  return result;
}

/** The event as the server will have it, to show it before the answer. */
export function viewOf(
  input: EventInput,
  base: EventView | null,
  id: string,
  userZone: string,
): EventView {
  const shared = {
    id,
    title: input.title ?? base?.title ?? "",
    notes: input.notes ?? base?.notes ?? "",
    // The version that the user saw, from which a next change counts on.
    version: base?.version ?? 1,
    occurrenceDate: base?.occurrenceDate ?? null,
    changed: !!base?.occurrenceDate,
    completed: base?.completed ?? false,
  };
  const dated = input.startDate !== undefined || input.endDate !== undefined;
  const timed = input.start !== undefined || input.end !== undefined;
  const allDay = dated || (!timed && !!base?.allDay);
  const kept = base?.allDay === allDay ? base : null;
  if (allDay) {
    const days = kept as Extract<EventView, { allDay: true }> | null;
    return {
      ...shared,
      allDay: true,
      startsAt: null,
      endsAt: null,
      timezone: null,
      startDate: input.startDate ?? days!.startDate,
      endDate: input.endDate ?? days!.endDate,
    };
  }
  const present = kept as Extract<EventView, { allDay: false }> | null;
  const stored = input.timeZone ?? present?.timezone ?? userZone;
  // A zone that this browser does not know cannot be calculated in.
  const timezone = isKnownTimeZone(stored) ? stored : userZone;
  const before = present && {
    startsAt: new Date(present.startsAt),
    endsAt: new Date(present.endsAt),
  };
  // The times were checked. Without any, those of the event stay.
  const instants = (timed ? timedInstants(input, before, timezone) : null) ?? before;
  const at = (instant: Date | undefined, local: string | undefined) =>
    (instant ?? instantOf(local!.slice(0, 10), local!.slice(11), timezone)).toISOString();
  return {
    ...shared,
    allDay: false,
    startsAt: at(instants?.startsAt, input.start),
    endsAt: at(instants?.endsAt, input.end),
    timezone,
    startDate: null,
    endDate: null,
  };
}

/** What stands against saving, by field. */
export function checkDraft(
  draft: EventDraft,
  base: EventView | null,
  userZone: string,
): Partial<Record<FieldName, Problem>> {
  const problems: Partial<Record<FieldName, Problem>> = {};
  if (!draft.title.trim()) problems.title = "titleMissing";
  // A rule that the form cannot show stays as the server has it.
  const rule = draft.repeat.mode === "other" ? null : ruleOf(draft.repeat);
  if (rule) {
    const parsed = parseRule(rule);
    if ("problem" in parsed) {
      problems[fieldOfProblem(parsed.problem)] = `rule.${parsed.problem}`;
    } else if (parsed.rule.until && parsed.rule.until < draft.startDate) {
      problems.until = "ruleEndsBeforeStart";
    }
  }
  for (const field of ["startDate", "endDate"] as const) {
    if (!isDay(draft[field])) problems[field] = "invalidDate";
  }
  if (!draft.allDay) {
    for (const field of ["startTime", "endTime"] as const) {
      if (!isTime(draft[field])) problems[field] = "invalidTime";
    }
  }
  if (problems.startDate || problems.startTime || problems.endDate || problems.endTime) {
    return problems;
  }
  if (draft.allDay) {
    if (draft.endDate < draft.startDate) problems.endDate = "endBeforeStart";
    return problems;
  }
  const input = changeInput(base && draftOf(base, userZone), draft);
  if (input.start === undefined && input.end === undefined) return problems;
  const present =
    base && !base.allDay
      ? { startsAt: new Date(base.startsAt), endsAt: new Date(base.endsAt) }
      : null;
  if (!timedInstants(input, present, draft.timeZone)) {
    problems[draft.endDate < draft.startDate ? "endDate" : "endTime"] = "endBeforeStart";
  }
  return problems;
}

/**
 * After a change elsewhere: what the user changed stays, everything else shows
 * what is there now. The times count as one, as half of each would make none.
 */
export function rebase(from: EventDraft, draft: EventDraft, current: EventDraft): EventDraft {
  const times = (of: EventDraft) => values({ ...of, title: "", notes: "", repeat: noRepeat });
  const when = times(draft) === times(from) ? current : draft;
  return {
    ...when,
    title: draft.title === from.title ? current.title : draft.title,
    notes: draft.notes === from.notes ? current.notes : draft.notes,
    repeat: ruleOf(draft.repeat) === ruleOf(from.repeat) ? current.repeat : draft.repeat,
  };
}

/**
 * The draft of the other target, a series or one of its occurrences. What the
 * user changed in title, notes, times of day and length comes along. The day is
 * that of the new target, and only a series has a rule. `dropped` says that a
 * typed day or rule did not come along.
 */
export function switchDraft(
  from: EventDraft,
  draft: EventDraft,
  to: EventDraft,
): { draft: EventDraft; dropped: boolean } {
  const next = { ...to };
  if (draft.title !== from.title) next.title = draft.title;
  if (draft.notes !== from.notes) next.notes = draft.notes;
  const span = ({ startDate, endDate }: EventDraft) =>
    isDay(startDate) && isDay(endDate) ? daysBetween(startDate, endDate) : null;
  const length = span(draft);
  const longer = length !== null && length !== span(from);
  const retimed =
    draft.allDay !== from.allDay ||
    (!draft.allDay && (draft.startTime !== from.startTime || draft.endTime !== from.endTime));
  if (retimed || longer) {
    const { allDay, startTime, endTime, rolled, timed } = draft;
    const days = length ?? span(to)!;
    const endDate = addDays(to.startDate, days) ?? to.endDate;
    Object.assign(next, { allDay, startTime, endTime, endDate, rolled, timed });
  }
  const dropped =
    draft.startDate !== from.startDate || ruleOf(draft.repeat) !== ruleOf(from.repeat);
  return { draft: next, dropped };
}

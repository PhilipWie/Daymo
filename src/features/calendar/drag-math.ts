// Where a drag ends up. Pure functions without DOM. "Wall" minutes count the
// clock of the user from midnight of the first shown day, 1440 for each day, as
// the columns of the time axis show them, also on days with a clock change.
import { instantOf } from "@/lib/due-date";
import { timedInstants } from "@/lib/event-time";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

import type { EventDraft } from "./draft";
import { dayMinutes } from "./layout";

export const stepMinutes = 15;
const MINUTE = 60_000;

export type Times = { startsAt: Date; endsAt: Date };

/** The minute of the day of a point of the axis of a day. */
export function axisMinute(y: number, top: number, height: number): number {
  if (height <= 0) return 0;
  return Math.min(Math.max((y - top) / height, 0), 1) * dayMinutes;
}

/**
 * A time moved by `by` minutes, then on a full step. Less than half a step
 * leaves it as it is, also if it is between steps.
 */
export function shifted(wall: number, by: number): number {
  if (Math.abs(by) < stepMinutes / 2) return wall;
  return Math.round((wall + by) / stepMinutes) * stepMinutes;
}

/** The start stays in the shown days, or where it already is outside them. */
export function movedStart(start: number, by: number, days: number): number {
  const next = shifted(start, by);
  const last = days * dayMinutes - stepMinutes;
  return Math.min(Math.max(next, Math.min(0, start)), Math.max(last, start));
}

/** A new block starts with the step under the pointer. */
export function plannedStart(wall: number, days: number): number {
  const day = Math.min(Math.floor(wall / dayMinutes), days - 1);
  const minute = Math.floor((wall - day * dayMinutes) / stepMinutes) * stepMinutes;
  return day * dayMinutes + Math.min(minute, dayMinutes - stepMinutes);
}

export function wallOf(instant: Date, first: PlainDate, zone: string): number {
  const local = localTimeAt(instant, zone);
  const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  return daysBetween(first, local.slice(0, 10)) * dayMinutes + minute;
}

export function instantAt(wall: number, first: PlainDate, zone: string): Date {
  const days = Math.floor(wall / dayMinutes);
  const minute = wall - days * dayMinutes;
  const pad = (value: number) => String(value).padStart(2, "0");
  const time = `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
  return instantOf(addDays(first, days)!, time, zone);
}

const resolved = (instant: Date, zone: string) => {
  const local = localTimeAt(instant, zone);
  return instantOf(local.slice(0, 10), local.slice(11), zone);
};

/**
 * A new start as the server will read it from the local time of `zone`: of an
 * hour that the clock repeats it takes the first pass. The present start stays
 * if it has that local time already.
 */
export function sentStart(instant: Date, present: Date, zone: string): Date {
  return localTimeAt(instant, zone) === localTimeAt(present, zone) ? present : resolved(instant, zone);
}

/**
 * The times from a start and a length of elapsed time. They are sent as local
 * times of `zone`, which cannot name the second pass of an hour that the clock
 * repeats. An end there gets the length on the clock instead.
 */
export function withLength(startsAt: Date, length: number, zone: string): Times {
  const endsAt = new Date(startsAt.getTime() + length);
  if (resolved(endsAt, zone).getTime() === endsAt.getTime()) return { startsAt, endsAt };
  const local = new Date(Date.parse(`${localTimeAt(startsAt, zone)}Z`) + length).toISOString();
  return { startsAt, endsAt: instantOf(local.slice(0, 10), local.slice(11, 16), zone) };
}

/**
 * The end at a wall time of the user, at least a step and at most `max` minutes
 * after the start. `zone` is the one that the times are sent in.
 */
export function resized(
  present: Times,
  endWall: number,
  first: PlainDate,
  userZone: string,
  zone: string,
  max = Infinity,
): Times {
  const start = present.startsAt.getTime();
  const length = instantAt(endWall, first, userZone).getTime() - start;
  const kept = Math.min(Math.max(length, stepMinutes * MINUTE), max * MINUTE);
  return withLength(present.startsAt, kept, zone);
}

/** The date and time fields of a draft, as local times of its zone. */
export function draftTimes({ startsAt, endsAt }: Times, zone: string) {
  const start = localTimeAt(startsAt, zone);
  const end = localTimeAt(endsAt, zone);
  return {
    startDate: start.slice(0, 10),
    startTime: start.slice(11),
    endDate: end.slice(0, 10),
    endTime: end.slice(11),
  };
}

/**
 * The draft moved by whole days. An event keeps both times of day, as in the
 * form. A block keeps its elapsed length, as the server does. `present` has the
 * instants of what is moved: a local time cannot name all of them.
 */
export function shiftDays(
  draft: EventDraft,
  days: number,
  present?: Times,
  block = false,
): EventDraft {
  const next = {
    ...draft,
    startDate: addDays(draft.startDate, days)!,
    endDate: addDays(draft.endDate, days)!,
  };
  if (draft.allDay) return next;
  const zone = draft.timeZone;
  const local = {
    start: `${next.startDate}T${next.startTime}`,
    end: `${next.endDate}T${next.endTime}`,
  };
  // Null if a clock change leaves no such times: then the length stays, too.
  if (!block && timedInstants(local, null, zone)) return next;
  const at = (date: string, time: string) => instantOf(date, time, zone);
  const { startsAt, endsAt } = present ?? {
    startsAt: at(draft.startDate, draft.startTime),
    endsAt: at(draft.endDate, draft.endTime),
  };
  const length = endsAt.getTime() - startsAt.getTime();
  const start = at(next.startDate, next.startTime);
  return { ...draft, ...draftTimes(withLength(start, length, zone), zone) };
}

/**
 * What a drag changed, from `before` to `dragged` of one occurrence, on the
 * draft of its series: a move shifts the start by the same days and time on the
 * clock and keeps the length, the lower edge changes the length by the same.
 * Null if one is all day and the other is not, or if too little would be left.
 */
export function carried(
  before: EventDraft,
  dragged: EventDraft,
  series: EventDraft,
  resize: boolean,
): EventDraft | null {
  if (before.allDay !== series.allDay || dragged.allDay !== series.allDay) return null;
  if (series.allDay) return shiftDays(series, daysBetween(before.startDate, dragged.startDate));
  const wall = (date: string, time: string) => Date.parse(`${date}T${time}:00Z`) / MINUTE;
  const start = (draft: EventDraft) => wall(draft.startDate, draft.startTime);
  const end = (draft: EventDraft) => wall(draft.endDate, draft.endTime);
  const by = resize ? 0 : start(dragged) - start(before);
  const longer = resize ? end(dragged) - end(before) : 0;
  const from = start(series) + by;
  const to = end(series) + by + longer;
  if (resize && to - from < Math.min(stepMinutes, end(series) - start(series))) return null;
  const at = (minutes: number) => new Date(minutes * MINUTE).toISOString();
  return {
    ...series,
    startDate: at(from).slice(0, 10),
    startTime: at(from).slice(11, 16),
    endDate: at(to).slice(0, 10),
    endTime: at(to).slice(11, 16),
  };
}

/**
 * What is marked on the axis of a day, from the press to where the pointer is,
 * up or down, each at the nearest step. At least one step in that direction.
 */
export function markedRange(anchor: number, minute: number): { start: number; end: number } {
  const near = (of: number) =>
    Math.min(Math.max(Math.round(of / stepMinutes) * stepMinutes, 0), dayMinutes);
  const from = near(anchor);
  let to = near(minute);
  if (to === from) to += minute < anchor ? -stepMinutes : stepMinutes;
  const start = Math.min(Math.max(Math.min(from, to), 0), dayMinutes - stepMinutes);
  return { start, end: Math.min(Math.max(from, to, start + stepMinutes), dayMinutes) };
}

// Where a drag ends up. Pure functions without DOM. "Wall" minutes count the
// clock of the user from midnight of the first shown day, 1440 for each day, as
// the columns of the time axis show them, also on days with a clock change.
import { instantOf } from "@/lib/due-date";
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

/** The draft of an event moved by whole days, with its times of day and length. */
export function shiftDays(draft: EventDraft, days: number): EventDraft {
  if (draft.allDay) {
    return {
      ...draft,
      startDate: addDays(draft.startDate, days)!,
      endDate: addDays(draft.endDate, days)!,
    };
  }
  const zone = draft.timeZone;
  const at = (date: string, time: string) => instantOf(date, time, zone);
  const length =
    at(draft.endDate, draft.endTime).getTime() - at(draft.startDate, draft.startTime).getTime();
  const start = at(addDays(draft.startDate, days)!, draft.startTime);
  return { ...draft, ...draftTimes(withLength(start, length, zone), zone) };
}

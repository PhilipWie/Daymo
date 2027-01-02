// Where a drag ends up. Pure functions without DOM. "Wall" minutes count the
// clock of the user from midnight of the first shown day, 1440 for each day, as
// the columns of the time axis show them, also on days with a clock change.
import { instantOf } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

import { dayMinutes } from "./layout";

export const stepMinutes = 15;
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

/** A dropped task starts with the step under the pointer. */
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

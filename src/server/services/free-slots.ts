// Free time for planning: the working hours of some days without the tasks that
// have a time. Reads only; the calculation is in `lib/free-slots`.
import { z } from "zod";

import { instantOf, today } from "../../lib/due-date";
import { daySchema as day } from "../../lib/day-range";
import type { PlainDate } from "../../lib/format";
import { freeSlots, type Slot } from "../../lib/free-slots";
import { addDays, daysBetween } from "../../lib/recurrence/dates";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";

import type { Author } from "./actor";
import { listCalendarTasks, type CalendarTask } from "./calendar";
import { ok, parse, type ReadResult } from "./results";
import { readTimeZone } from "./user-settings";

export const maxSlotDays = 31;
export const maxSlotMinutes = 24 * 60;
/** What a task with a time and without a length takes. */
const defaultMinutes = 30;
/** From Sunday, as `getUTCDay` counts. */
export const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

const time = /^([01]\d|2[0-3]):[0-5]\d$/;

const schema = z
  .strictObject({
    from: day,
    to: day,
    minMinutes: z.int().min(1).max(maxSlotMinutes).default(30),
    workStart: z.string().regex(time).default("08:00"),
    workEnd: z
      .string()
      .refine((value) => value === "24:00" || time.test(value))
      .default("18:00"),
    weekdays: z.array(z.enum(weekdays)).min(1).max(weekdays.length).optional(),
  })
  .refine(({ from, to }) => to >= from && daysBetween(from, to) < maxSlotDays, {
    path: ["to"],
  })
  // Both are `HH:MM`, so they compare as text.
  .refine(({ workStart, workEnd }) => workEnd > workStart, { path: ["workEnd"] });

export type FreeTime = {
  timeZone: string;
  slots: Slot[];
  /** The tasks without a time on the searched days that have some. */
  wholeDay: { date: PlainDate; tasks: CalendarTask[] }[];
};

/**
 * Busy are all tasks with a time, also completed ones, as the calendar shows
 * them, but not those in the trash or in archived projects. Tasks without a time
 * are only named. Days before today are left out, and today starts from `now`.
 */
export async function findFreeSlots(
  by: Author,
  input: unknown,
  db: Database = getDb(),
  now = new Date(),
): Promise<ReadResult<FreeTime>> {
  const { data, failure } = parse(schema, input);
  if (failure) return failure;
  const { from, to } = data;
  const timeZone = parseTimeZone(await readTimeZone(by, db)) ?? defaultTimeZone;
  const found = await listCalendarTasks(by, { from, to }, db, now);
  if (found.status !== "ok") return found;

  const current = today(now, timeZone);
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, n) => addDays(from, n)!)
    .filter((date) => date >= current)
    .filter((date) => {
      const weekday = weekdays[instantOf(date, "00:00", "UTC").getUTCDay()]!;
      return data.weekdays?.includes(weekday) ?? true;
    });
  const busy = found.value.flatMap(({ date, dueTime, estimateMinutes }) => {
    if (!dueTime) return [];
    const start = instantOf(date, dueTime, timeZone);
    const end = new Date(start.getTime() + (estimateMinutes ?? defaultMinutes) * 60_000);
    return [{ start, end }];
  });
  const whole = found.value.filter((task) => !task.dueTime && task.state !== "done");

  return ok({
    timeZone,
    slots: freeSlots({ ...data, days, timeZone, busy, now }),
    wholeDay: days.flatMap((date) => {
      const named = whole.filter((task) => task.date <= date && (task.lastDate ?? task.date) >= date);
      return named.length ? [{ date, tasks: named }] : [];
    }),
  });
}

// Free time for planning: the working hours of some days without what the
// calendar shows at a time. Reads only; the calculation is in `lib/free-slots`.
import { z } from "zod";

import { instantOf, today } from "../../lib/due-date";
import { occurrenceDateSchema as day } from "../../lib/event-input";
import type { PlainDate } from "../../lib/format";
import { freeSlots, type Slot } from "../../lib/free-slots";
import { addDays, daysBetween } from "../../lib/recurrence/dates";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";

import type { Author } from "./actor";
import { listEvents, type ListedEvent } from "./events";
import { ok, parse, type ReadResult } from "./results";
import { listBlocks } from "./time-blocks";
import { readTimeZone } from "./user-settings";

export const maxSlotDays = 31;
export const maxSlotMinutes = 24 * 60;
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
  /** The all-day events of the searched days that have some. */
  allDay: { date: PlainDate; events: ListedEvent[] }[];
};

/**
 * Busy are timed events and time blocks, as the calendar lists them: also the
 * blocks of completed tasks, which it shows at their time, but not those of tasks
 * in the trash or in archived projects. All-day events are only named. Days
 * before today are left out, and today starts from `now`.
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
  const events = await listEvents(by, { from, to, timeZone }, db);
  if (events.status !== "ok") return events;
  const blocks = await listBlocks(by, { from, to, timeZone }, db);
  if (blocks.status !== "ok") return blocks;

  const current = today(now, timeZone);
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, n) => addDays(from, n)!)
    .filter((date) => date >= current)
    .filter((date) => {
      const weekday = weekdays[instantOf(date, "00:00", "UTC").getUTCDay()]!;
      return data.weekdays?.includes(weekday) ?? true;
    });
  const busy = [
    ...events.value.flatMap(({ allDay, startsAt, endsAt }) =>
      allDay ? [] : [{ start: startsAt!, end: endsAt! }],
    ),
    ...blocks.value.map(({ startsAt, endsAt }) => ({ start: startsAt, end: endsAt })),
  ];
  const whole = events.value.filter((event) => event.allDay);

  return ok({
    timeZone,
    slots: freeSlots({ ...data, days, timeZone, busy, now }),
    allDay: days.flatMap((date) => {
      const found = whole.filter((event) => event.startDate! <= date && event.endDate! >= date);
      return found.length ? [{ date, events: found }] : [];
    }),
  });
}

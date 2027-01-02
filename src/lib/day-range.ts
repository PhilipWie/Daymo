// The days that the calendar and the free time take.
import { z } from "zod";

import { daysBetween } from "./recurrence/dates";
import { dueDateSchema } from "./task-input";

export const entryYears = { first: 1900, last: 2999 };
export const maxRangeDays = 100;

export const daySchema = dueDateSchema.refine((value) => {
  const year = Number(value.slice(0, 4));
  return year >= entryYears.first && year <= entryYears.last;
}, "Year out of range");

/** The days from `from` to `to`, both included. */
export const rangeSchema = z
  .strictObject({ from: daySchema, to: daySchema })
  .refine(({ from, to }) => to >= from && daysBetween(from, to) < maxRangeDays, {
    path: ["to"],
    message: "Invalid range",
  });

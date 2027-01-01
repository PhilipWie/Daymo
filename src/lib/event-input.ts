// The input of the event service. The UI and MCP use the same schemas, so that
// both accept exactly the same values.
import { z } from "zod";

import { daysBetween } from "./recurrence/dates";
import { recurrenceRuleSchema } from "./recurrence/rule";
import { dueDateSchema, expectedVersion, itemIdSchema, maxLength, name, text } from "./task-input";
import { parseTimeZone } from "./time-zone";

export const eventYears = { first: 1900, last: 2999 };
export const maxRangeDays = 100;

const inYears = (value: string) => {
  const year = Number(value.slice(0, 4));
  return year >= eventYears.first && year <= eventYears.last;
};
const day = dueDateSchema.refine(inYears, "Year out of range");
/** A local date and time without offset, `YYYY-MM-DDTHH:MM`. */
export const localTime = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/)
  .refine((value) => day.safeParse(value.slice(0, 10)).success, "Invalid date");
export const zone = z.string().transform((value, context) => {
  const known = parseTimeZone(value);
  if (known) return known;
  context.addIssue({ code: "custom", message: "Unknown time zone" });
  return z.NEVER;
});

/** The fields of the two forms of an event. */
const times = {
  start: localTime.optional(),
  end: localTime.optional(),
  /** The zone of `start` and `end`. */
  timeZone: zone.optional(),
  startDate: day.optional(),
  /** The last day, inclusive. */
  endDate: day.optional(),
};
type Times = z.output<z.ZodObject<typeof times>>;

const timedFields = ["start", "end", "timeZone"] as const;
const dayFields = ["startDate", "endDate"] as const;

/** Refuses fields of both forms, naming those of the timed one. */
function oneForm(value: Times, context: z.RefinementCtx) {
  if (!dayFields.some((field) => value[field] !== undefined)) return;
  for (const field of timedFields) {
    if (value[field] !== undefined) {
      context.addIssue({ code: "custom", path: [field], message: "Not for an all-day event" });
    }
  }
}

/** A timed event has `start` and `end`, an all-day one `startDate` and `endDate`. */
export const createEventSchema = z
  .strictObject({
    /** Chosen by the caller, so that sending it again creates no second event. */
    id: itemIdSchema.optional(),
    title: name(maxLength.title),
    notes: text().max(maxLength.notes).default(""),
    ...times,
    recurrenceRule: recurrenceRuleSchema.nullable().optional(),
  })
  .superRefine((value, context) => {
    oneForm(value, context);
    const allDay = dayFields.some((field) => value[field] !== undefined);
    for (const field of allDay ? dayFields : (["start", "end"] as const)) {
      if (value[field] === undefined) {
        context.addIssue({ code: "custom", path: [field], message: "Required" });
      }
    }
  });

/** Only the given fields change. Changing the form needs both ends of the new one. */
export const updateEventSchema = z
  .strictObject({
    title: name(maxLength.title).optional(),
    notes: text().max(maxLength.notes).optional(),
    ...times,
    /** Null ends the repetition: the event is then a single one. */
    recurrenceRule: recurrenceRuleSchema.nullable().optional(),
    /** Removes the changed occurrences that the new series no longer has. */
    dropExceptions: z.boolean().optional(),
    /** Refuses times that move the first day of a series or change its number of days. */
    keepDays: z.boolean().optional(),
    expectedVersion,
  })
  .superRefine(oneForm);

/** The date of an occurrence in its series. */
export const occurrenceDateSchema = day;

/** Only the given fields of the occurrence change. */
export const updateOccurrenceSchema = z
  .strictObject({
    title: name(maxLength.title).optional(),
    notes: text().max(maxLength.notes).optional(),
    ...times,
    expectedVersion,
  })
  .superRefine(oneForm);

const isRange = ({ from, to }: { from: string; to: string }) =>
  to >= from && daysBetween(from, to) < maxRangeDays;

/** The days from `from` to `to`, both included, in the given zone or that of the user. */
export const listEventsSchema = z
  .strictObject({ from: day, to: day, timeZone: zone.optional() })
  .refine(isRange, { path: ["to"], message: "Invalid range" });

/** The days from `from` to `to`, both included, of the tasks that are due in them. */
export const listDueTasksSchema = z
  .strictObject({ from: day, to: day })
  .refine(isRange, { path: ["to"], message: "Invalid range" });

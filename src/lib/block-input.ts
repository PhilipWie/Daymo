// The input of the time block service. The UI and MCP use the same schemas.
import { z } from "zod";

import { maxBlockMinutes } from "./block-length";
import { listEventsSchema, localTime, zone } from "./event-input";
import { dueDateSchema, expectedVersion, itemIdSchema } from "./task-input";

const times = {
  /** A local date and time, `YYYY-MM-DDTHH:MM`. */
  start: localTime.optional(),
  end: localTime.optional(),
  /** The length, instead of `end`. */
  minutes: z.number().int().min(1).max(maxBlockMinutes).optional(),
  /** The zone of `start` and `end`, else that of the user. */
  timeZone: zone.optional(),
};

/** `end` and `minutes` say the same, so only one of them is taken. */
function oneEnd(value: { end?: string; minutes?: number }, context: z.RefinementCtx) {
  if (value.end !== undefined && value.minutes !== undefined) {
    context.addIssue({ code: "custom", path: ["minutes"], message: "Not together with end" });
  }
}

export const createBlockSchema = z
  .strictObject({
    /** Chosen by the caller, so that sending it again creates no second block. */
    id: itemIdSchema.optional(),
    taskId: itemIdSchema,
    ...times,
    start: localTime,
  })
  .superRefine((value, context) => {
    oneEnd(value, context);
    if (value.end === undefined && value.minutes === undefined) {
      context.addIssue({ code: "custom", path: ["end"], message: "Required" });
    }
  });

/** Moving the start alone keeps the length. */
export const updateBlockSchema = z
  .strictObject({ ...times, expectedVersion })
  .superRefine(oneEnd);

/** To move a task from the day before `to` to it. */
export const postponeTaskSchema = z.strictObject({
  to: dueDateSchema,
  expectedVersion: z.int(),
  /** The blocks of the task on that day before, as the caller saw them. */
  blocks: z.array(z.strictObject({ id: itemIdSchema, version: z.int() })).max(200),
});

/** The days from `from` to `to`, both included, as for events. */
export const listBlocksSchema = listEventsSchema;

// The input of the focus service. The UI and MCP use the same schemas.
import { z } from "zod";

import { focusKinds, maxFocusMinutes } from "./focus";
import { focusPeriods } from "./focus-stats";
import { dueDateSchema, expectedVersion, itemIdSchema } from "./task-input";

export const startFocusSchema = z
  .strictObject({
    /** Chosen by the caller, so that sending it again starts no second session. */
    id: itemIdSchema.optional(),
    kind: z.enum(focusKinds),
    taskId: itemIdSchema.optional(),
    /** The planned length, else that of the settings. */
    minutes: z.int().min(1).optional(),
  })
  .superRefine(({ kind, minutes }, context) => {
    if (minutes !== undefined && minutes > maxFocusMinutes[kind]) {
      context.addIssue({ code: "custom", path: ["minutes"], message: "Too long" });
    }
  });

export const focusChangeSchema = z.strictObject({ expectedVersion });

export const listFocusSchema = z.strictObject({ date: dueDateSchema });

export const focusStatsSchema = z.strictObject({ period: z.enum(focusPeriods) });

export const maxTotalledTasks = 1_000;
export const focusTotalsSchema = z.strictObject({
  taskIds: z.array(itemIdSchema).max(maxTotalledTasks),
});

const minutes = (max: number) => z.int().min(1).max(max);
/** Only the lengths to change, at least one. */
export const focusLengthsSchema = z
  .strictObject({
    focusMinutes: minutes(maxFocusMinutes.focus).optional(),
    shortBreakMinutes: minutes(maxFocusMinutes.short_break).optional(),
    longBreakMinutes: minutes(maxFocusMinutes.long_break).optional(),
  })
  .refine((lengths) => Object.values(lengths).some((value) => value !== undefined));

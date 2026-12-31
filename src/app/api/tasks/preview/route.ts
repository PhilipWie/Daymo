// The next dates of a rule, for the form. The server calculates them, so that the
// browser needs no recurrence library.
import { z } from "zod";

import { recurrenceRuleSchema } from "@/lib/recurrence/rule";
import { authorOf } from "@/server/services/actor";
import { protectedRoute } from "@/server/auth/protected";
import { json } from "@/server/change-route";
import { previewDates } from "@/server/services/recurrence-preview";

const query = z.strictObject({
  rule: recurrenceRuleSchema,
  start: z.iso.date(),
  dueDate: z.iso.date(),
  /** The saved task, if there is one. */
  task: z.uuid().optional(),
});

export const GET = protectedRoute(async (session, request: Request) => {
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return json({ error: "invalid" }, 400);
  const { task: taskId, ...series } = input.data;
  return json(await previewDates(authorOf(session), { ...series, taskId }));
});

// The tools about the focus timer.
import { z } from "zod";

import { focusKinds, focusStatuses, plannedEnd, remainingSeconds } from "../../lib/focus";
import { isoWithOffset } from "../../lib/time-zone";
import { getFocus, type ListedSession } from "../services/focus";

import { userZone } from "./calendar";
import { unwrap } from "./results";
import { defineTool } from "./tool";

export const sessionSchema = z.object({
  id: z.string(),
  kind: z.enum(focusKinds),
  status: z.enum(focusStatuses).describe("running or paused."),
  taskId: z.string().nullable(),
  taskTitle: z.string().nullable().describe("Null without a task, or if it is in the trash."),
  plannedSeconds: z.int(),
  remainingSeconds: z.int().describe("At the time of the answer. It stands while paused."),
  startedAt: z.string().describe("ISO 8601 with offset."),
  endsAt: z.string().nullable().describe("When it ends by itself. Null while paused."),
  version: z.int(),
});

export function sessionView(
  session: ListedSession,
  now: Date,
  timeZone: string,
): z.input<typeof sessionSchema> {
  const end = plannedEnd(session);
  return {
    id: session.id,
    kind: session.kind,
    status: session.status,
    taskId: session.taskId,
    taskTitle: session.title,
    plannedSeconds: session.plannedSeconds,
    remainingSeconds: remainingSeconds(session, now),
    startedAt: isoWithOffset(session.startedAt, timeZone),
    endsAt: end && isoWithOffset(end, timeZone),
    version: session.version,
  };
}

const status = defineTool({
  name: "get_focus_status",
  scope: "read",
  title: "Get the focus timer",
  description: [
    "Says whether the focus timer of the user runs: a focus session, optionally on a task,",
    "or a break. At most one is running or paused. Use it before start_focus or stop_focus,",
    "and to see how long the user is still busy.",
    "A session whose time is up is completed at its planned end by this call, as in the app.",
    "`rounds` counts the completed focus sessions of today since the last long break, and",
    "`suggested` is what comes next.",
  ].join(" "),
  input: z.strictObject({}),
  output: z.object({
    session: sessionSchema.nullable().describe("Null if the timer does not run."),
    rounds: z.int(),
    suggested: z.enum(focusKinds),
    lengths: z
      .object({ focusMinutes: z.int(), shortBreakMinutes: z.int(), longBreakMinutes: z.int() })
      .describe("The lengths that the user has set."),
    now: z.string().describe("ISO 8601 with offset."),
    timeZone: z.string().describe("The time zone of the user."),
  }),
  async run(author) {
    const { now, session, lengths, rounds, suggested } = unwrap(await getFocus(author)).value;
    const timeZone = await userZone(author);
    return {
      session: session && sessionView(session, now, timeZone),
      rounds,
      suggested,
      lengths,
      now: isoWithOffset(now, timeZone),
      timeZone,
    };
  },
});

export const focusTools = [status];

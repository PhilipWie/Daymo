// The tools about the focus timer.
import { z } from "zod";

import { today } from "../../lib/due-date";
import {
  elapsedSeconds,
  focusKinds,
  focusStatuses,
  isActive,
  maxFocusMinutes,
  plannedEnd,
  remainingSeconds,
} from "../../lib/focus";
import { isoWithOffset } from "../../lib/time-zone";
import type { ToolAuthor } from "../services/actor";
import {
  cancelFocus,
  checkStart,
  finishFocus,
  getFocus,
  getSession,
  listFocus,
  startFocus,
  type FocusSession,
  type ListedSession,
} from "../services/focus";
import { getTask } from "../services/tasks";

import { userZone } from "./calendar";
import { createOnce, idempotencyKey } from "./idempotency";
import { conflictError, logFailure, ToolError, unwrap } from "./results";
import { defineTool } from "./tool";

export const sessionSchema = z.object({
  id: z.string(),
  kind: z.enum(focusKinds),
  status: z.enum(focusStatuses).describe("completed and cancelled ones are over."),
  taskId: z.string().nullable(),
  taskTitle: z.string().nullable().describe("Null without a task, or if it is in the trash."),
  plannedSeconds: z.int(),
  remainingSeconds: z.int().describe("At the time of the answer. It stands while paused."),
  startedAt: z.string().describe("ISO 8601 with offset."),
  endsAt: z.string().nullable().describe("When it ends by itself. Null while paused."),
  version: z.int(),
});

export function sessionView(
  session: FocusSession & Pick<ListedSession, "title">,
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

/** A session that a service returned, as get_focus_status gives it. */
async function viewOf(author: ToolAuthor, session: FocusSession, timeZone: string) {
  const { now } = unwrap(await getFocus(author)).value;
  // A task in the trash is not found, and then has no title.
  const task = session.taskId ? await getTask(author, session.taskId) : undefined;
  const title = task?.status === "ok" ? task.value.title : null;
  return sessionView({ ...session, title }, now, timeZone);
}

const ways = z.enum(["finish", "cancel"]);
const end = { finish: finishFocus, cancel: cancelFocus };

/** Whether the session ran its planned time, and so was completed by itself. */
const ranOut = (session: FocusSession) =>
  session.status === "completed" &&
  elapsedSeconds(session, session.endedAt!) >= session.plannedSeconds;

const RECENT_MS = 3_600_000;

/** The session that ended last, if that was within the last hour. */
async function lastEnded(author: ToolAuthor, now: Date, timeZone: string) {
  // It may have started before midnight.
  const earliest = new Date(now.getTime() - 4 * RECENT_MS);
  const days = new Set([today(earliest, timeZone), today(now, timeZone)]);
  const sessions: ListedSession[] = [];
  for (const date of days) sessions.push(...unwrap(await listFocus(author, { date })).value);
  return sessions
    .filter((each) => each.endedAt && now.getTime() - each.endedAt.getTime() < RECENT_MS)
    .sort((a, b) => a.endedAt!.getTime() - b.endedAt!.getTime())
    .at(-1);
}

/** Why nothing was started: the active session, and how to replace exactly this one. */
async function activeRefusal(author: ToolAuthor, timeZone: string) {
  const { now, session } = unwrap(await getFocus(author)).value;
  if (!session) {
    return new ToolError("Nothing was started, as another session had just ended. Call again.");
  }
  const found = sessionView(session, now, timeZone);
  const replace = JSON.stringify({ sessionId: found.id, version: found.version, as: "finish" });
  return new ToolError(
    `A session is already ${found.status}, so nothing was started. It is: ${JSON.stringify(found)} ` +
      `Ask the user before you end it. To replace it, call again with replace: ${replace}. ` +
      'With "as": "finish" its time counts, with "cancel" it does not.',
  );
}

const start = defineTool({
  name: "start_focus",
  scope: "read_write",
  title: "Start the focus timer",
  description: [
    "Starts the focus timer of the user: a focus session, optionally on a task, or a break.",
    "At most one is running or paused. If one is, nothing is started and the answer shows it.",
    "Only if the user wants to replace it, call again with `replace` naming its ID and",
    "version. Without `minutes` the length that the user has set is used.",
    'Example: { "kind": "focus", "taskId": "…", "minutes": 50 }.',
    "Give an `idempotencyKey` so that a retry does not start a second session. A repeated",
    "call answers `created: false` with the present state of that session.",
  ].join(" "),
  input: z.strictObject({
    kind: z.enum(focusKinds).default("focus"),
    taskId: z
      .uuid()
      .describe("An open task to work on, from search_tasks. Not for a break.")
      .optional(),
    minutes: z
      .int()
      .min(1)
      .max(maxFocusMinutes.focus)
      .describe(
        `At most ${maxFocusMinutes.focus} for focus, ${maxFocusMinutes.short_break} for a ` +
          `short and ${maxFocusMinutes.long_break} for a long break.`,
      )
      .optional(),
    replace: z
      .strictObject({
        sessionId: z.uuid(),
        version: z.int().min(1),
        as: ways.describe("finish: its time counts. cancel: it does not."),
      })
      .describe("The running or paused session to end first, as the refusal named it.")
      .optional(),
    idempotencyKey,
  }),
  output: z.object({
    session: sessionSchema,
    created: z.boolean().describe("False: an earlier call with this key started it."),
    replaced: z
      .object({ sessionId: z.string(), as: ways })
      .optional()
      .describe("The session that this call ended."),
    timeZone: z.string().describe("The time zone of the user."),
  }),
  destructive: true,
  async run(author, { idempotencyKey: key, replace, ...input }) {
    const timeZone = await userZone(author);
    // Also finds the session of an earlier call with the key, before anything is ended.
    const begin = () =>
      createOnce(author, { tool: "start_focus", kind: "focus_session", key }, (id) =>
        startFocus(author, { ...input, ...(id && { id }) }),
      );

    let result = await begin();
    let replaced: { sessionId: string; as: z.output<typeof ways> } | undefined;
    if (result.status === "already_active") {
      const { current } = result;
      const named =
        replace &&
        current.id === replace.sessionId.toLowerCase() &&
        current.version === replace.version;
      if (!named) throw await activeRefusal(author, timeZone);
      // A wrong call must end nothing.
      unwrap(await checkStart(author, input));
      const ended = await end[replace.as](author, current.id, {
        expectedVersion: replace.version,
      });
      if (ended.status === "conflict") {
        throw conflictError(await viewOf(author, ended.current, timeZone));
      }
      if (unwrap(ended).changeId) replaced = { sessionId: current.id, as: replace.as };

      const done = replaced
        ? `The session ${current.id} was ended (${replace.as}), but the new one was not started. `
        : "";
      try {
        result = await begin();
        if (result.status === "already_active") throw await activeRefusal(author, timeZone);
      } catch (error) {
        if (!done) throw error;
        if (error instanceof ToolError) throw new ToolError(done + error.message);
        logFailure("Tool start_focus", error);
        throw new ToolError(`${done}Something went wrong in Daymo. Call get_focus_status.`);
      }
    }
    if (result.status !== "ok") throw await activeRefusal(author, timeZone);
    return {
      session: await viewOf(author, result.value, timeZone),
      created: !!result.changeId,
      replaced,
      timeZone,
    };
  },
});

const stop = defineTool({
  name: "stop_focus",
  scope: "read_write",
  title: "Stop the focus timer",
  description: [
    "Stops the running or paused focus session or break. With `as` finish, the default, its",
    "real time counts; with cancel it does not count. Without `sessionId` it stops what is",
    "active. With `version`, nothing is written if the session was changed since.",
    "A session whose time is up is completed by itself at its planned end, and counts.",
    "Pausing is not possible with these tools.",
  ].join(" "),
  input: z.strictObject({
    sessionId: z.uuid().describe("From get_focus_status.").optional(),
    version: z.int().min(1).describe("Of the session.").optional(),
    as: ways.default("finish"),
  }),
  output: z.object({
    session: sessionSchema.nullable().describe("Null if there was nothing to stop."),
    stopped: z.boolean().describe("This call ended the session."),
    note: z.string().optional(),
    timeZone: z.string().describe("The time zone of the user."),
  }),
  destructive: true,
  async run(author, { sessionId, version, as }) {
    const timeZone = await userZone(author);
    const { now, session: active } = unwrap(await getFocus(author)).value;
    const id = sessionId ?? (active && isActive(active.status) ? active.id : undefined);
    const timeUp = "Its time was up, so it was completed by itself and counts.";

    if (!id) {
      const last = await lastEnded(author, now, timeZone);
      return {
        session: null,
        stopped: false,
        note:
          "Nothing is running or paused, so nothing was stopped." +
          (last && ranOut(last)
            ? ` The last session, until ${isoWithOffset(last.endedAt!, timeZone)}, ran its ` +
              "full time: it was completed by itself and counts."
            : ""),
        timeZone,
      };
    }

    const result = await end[as](author, id, { expectedVersion: version });
    if (result.status === "conflict" || (result.status === "invalid" && as === "cancel")) {
      const current =
        result.status === "conflict" ? result.current : unwrap(await getSession(author, id)).value;
      if (ranOut(current)) {
        return {
          session: await viewOf(author, current, timeZone),
          stopped: false,
          note: `${timeUp} It cannot be cancelled any more.`,
          timeZone,
        };
      }
      if (result.status === "conflict") {
        throw conflictError(await viewOf(author, result.current, timeZone));
      }
    }
    const { value, changeId } = unwrap(result, {
      notFound: "Session not found. Call get_focus_status for the present one.",
    });
    return {
      session: await viewOf(author, value, timeZone),
      stopped: !!changeId,
      ...(!changeId && {
        note: ranOut(value) ? timeUp : "It was over already, so nothing was changed.",
      }),
      timeZone,
    };
  },
});

export const focusTools = [status, start, stop];

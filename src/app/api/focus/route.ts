// The focus timer for the browser. As thin an adapter as `/api/blocks`.
import { z } from "zod";

import type { FocusReply, FocusResult } from "@/lib/focus";
import { focusStatsSchema, listFocusSchema } from "@/lib/focus-input";
import type { FocusStatsView } from "@/lib/focus-stats";
import { itemIdSchema } from "@/lib/task-input";
import { authorOf, type Author } from "@/server/services/actor";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange, versionsOf } from "@/server/change-route";
import * as focus from "@/server/services/focus";
import { setFocusLengths } from "@/server/services/user-settings";
import type { Session } from "@/server/services/auth";

/** The day whose sessions the answer brings too. */
const asked = { date: listFocusSchema.shape.date.optional() };
const id = z.string().max(100);

const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    // Without an ID, sending it again after the session ended would start another.
    input: z.looseObject({ id }),
    ...asked,
  }),
  z.strictObject({
    type: z.enum(["pause", "resume", "finish", "cancel", "remove"]),
    id,
    // Without a version, a change of another device would be overwritten.
    input: z.strictObject({ expectedVersion: z.int().min(1) }),
    ...asked,
  }),
  z.strictObject({ type: z.literal("lengths"), input: z.looseObject({}), ...asked }),
]);
type Body = z.output<typeof bodySchema>;

const actions = {
  pause: focus.pauseFocus,
  resume: focus.resumeFocus,
  finish: focus.finishFocus,
  cancel: focus.cancelFocus,
  remove: focus.removeFocus,
};

/** As JSON writes it, with instants as text. */
const wire = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T;

async function answer(session: Session, body: Body): Promise<FocusResult> {
  if (body.type === "lengths") {
    return (await setFocusLengths(session, body.input))
      ? { status: "ok", item: null, changed: true, changeId: null, versions: [] }
      : { status: "invalid", reason: "invalid_input", fields: [] };
  }
  const by = authorOf(session);
  const result =
    body.type === "start"
      ? await focus.startFocus(by, body.input)
      : await actions[body.type](by, body.id, body.input);
  switch (result.status) {
    case "ok": {
      const { changeId } = result;
      return {
        status: "ok",
        item: wire(result.value),
        changed: changeId !== null,
        changeId,
        versions: await versionsOf(by, changeId),
      };
    }
    case "conflict":
    case "already_active":
      return { status: result.status, current: wire(result.current) };
    case "invalid": {
      const { reason, fields = [] } = result;
      return { status: "invalid", reason, fields };
    }
    default:
      return { status: "not_found" };
  }
}

async function read(by: Author, date: string | undefined) {
  const [state, day] = await Promise.all([
    focus.getFocus(by),
    date ? focus.listFocus(by, { date }) : undefined,
  ]);
  if (state.status !== "ok" || (day && day.status !== "ok")) {
    throw new Error("Focus could not be read");
  }
  return wire<Required<Pick<FocusReply, "state">> & Pick<FocusReply, "day">>({
    state: state.value,
    day: day?.value,
  });
}

/** The focus seconds of one task, zero for one without any that is shown. */
async function totalOf(by: Author, taskId: string) {
  const totals = await focus.focusTotals(by, { taskIds: [taskId] });
  if (totals.status !== "ok") throw new Error("Focus could not be read");
  return Object.values(totals.value)[0] ?? 0;
}

/** Where the time of a week or month went. */
async function statsOf(by: Author, period: string) {
  const stats = await focus.focusStats(by, { period });
  if (stats.status !== "ok") throw new Error("Focus could not be read");
  return wire<FocusStatsView>(stats.value);
}

export const GET = protectedRoute(async (session, request: Request) => {
  const query = new URL(request.url).searchParams;
  // A value that is given twice is as wrong as an empty one.
  const one = (name: string) => {
    const values = query.getAll(name);
    return values.length > 1 ? "" : values[0];
  };
  const date = asked.date.safeParse(one("date"));
  const taskId = itemIdSchema.optional().safeParse(one("total"));
  const period = focusStatsSchema.shape.period.optional().safeParse(one("period"));
  if (!date.success || !taskId.success || !period.success) {
    return json({ error: "invalid" }, 400);
  }
  const by = authorOf(session);
  const [views, total, stats] = await Promise.all([
    read(by, date.data),
    taskId.data ? totalOf(by, taskId.data) : undefined,
    period.data ? statsOf(by, period.data) : undefined,
  ]);
  return json({ ...views, total, stats });
});

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const result = await answer(session, body);
  // The change is made. If the state cannot be read now, the answer still says so.
  const views = await read(authorOf(session), body.date).catch(() => undefined);
  return json({ result, ...views } satisfies FocusReply);
});

// Changes of time blocks from the browser, and the task of a block. As thin an
// adapter as `/api/calendar`.
import { z } from "zod";

import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import {
  toBlockTimes,
  type BlockReply,
  type BlockResult,
  type BlockTaskReply,
} from "@/features/planning/types";
import { addPlanned, listsSchema, readSnapshot } from "@/features/tasks/snapshot";
import { listKey, toTaskView } from "@/features/tasks/types";
import { listDueTasksSchema } from "@/lib/event-input";
import { itemIdSchema } from "@/lib/task-input";
import { authorOf, type Author } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { changedVersions } from "@/server/services/history";
import { getTask, listTasks } from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";

/** What the views on screen want back with the answer. */
const asked = { range: listDueTasksSchema.optional(), lists: listsSchema.optional() };
const id = z.string().max(100);

const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    // Without an ID, sending it again would create a second block.
    input: z.looseObject({ id }),
    ...asked,
  }),
  z.strictObject({
    type: z.literal("createWithTask"),
    input: z.strictObject({ task: z.looseObject({ id }), block: z.looseObject({ id }) }),
    ...asked,
  }),
  z.strictObject({
    type: z.enum(["update", "remove"]),
    id,
    // Without a version, a change of another device would be overwritten.
    input: z.looseObject({ expectedVersion: z.int().min(1) }),
    ...asked,
  }),
]);

function write(by: Author, body: z.output<typeof bodySchema>) {
  switch (body.type) {
    case "create":
      return blocks.createBlock(by, body.input);
    case "createWithTask":
      return blocks.createTaskWithBlock(by, body.input);
    case "update":
      return blocks.updateBlock(by, body.id, body.input);
    case "remove":
      return blocks.removeBlock(by, body.id, body.input);
  }
}

async function answer(session: Session, body: z.output<typeof bodySchema>): Promise<BlockResult> {
  const by = authorOf(session);
  const result = await write(by, body);
  switch (result.status) {
    case "ok": {
      const { changeId } = result;
      // Without them the page only expects older versions, and asks the user.
      const versions = changeId
        ? await changedVersions(by, changeId).catch(() => undefined)
        : undefined;
      return {
        status: "ok",
        item: toBlockTimes(result.value),
        changed: changeId !== null,
        changeId,
        versions: versions?.status === "ok" ? versions.value : [],
      };
    }
    case "conflict":
      return { status: "conflict", current: toBlockTimes(result.current) };
    case "invalid": {
      const { reason, fields = [] } = result;
      return { status: "invalid", reason, fields };
    }
    default:
      return { status: "not_found" };
  }
}

/**
 * The task with its subtasks, as the task dialog takes it, and its list, in which
 * the dialog finds them. The task itself has its planned time too, as a completed
 * one can be behind the newest, which are all that the list has.
 */
export const GET = protectedRoute(async (session, request: Request) => {
  const by = authorOf(session);
  const values = new URL(request.url).searchParams.getAll("taskId");
  const taskId = itemIdSchema.safeParse(values.length === 1 ? values[0] : undefined);
  if (!taskId.success) return json({ error: "invalid" }, 400);
  const task = await getTask(by, taskId.data);
  if (task.status !== "ok") return json({ status: "not_found" });
  const subtasks = await listTasks(by, { parentId: taskId.data });
  if (subtasks.status !== "ok") throw new Error("Subtasks could not be listed");
  const view = toTaskView(task.value, subtasks.value);
  await addPlanned(session, [view]);
  const snapshot = await readSnapshot(session, [listKey(view.projectId)]);
  return json({ task: view, snapshot } satisfies BlockTaskReply);
});

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const result = await answer(session, body);
  // The change is made. If a view cannot be read now, the answer still says so.
  const [calendar, tasks] = await Promise.all([
    body.range && readCalendarSnapshot(session, body.range).catch(() => undefined),
    body.lists && readSnapshot(session, body.lists).catch(() => undefined),
  ]);
  return json({ result, calendar, tasks } satisfies BlockReply);
});

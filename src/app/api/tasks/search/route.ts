// The search view of the browser. POST, although it only reads, so that what the
// user searches for is not part of the address of these requests. A thin
// adapter, the services validate the input.
import { z } from "zod";

import type { OpenReply, RecheckReply, SearchReply } from "@/features/search/types";
import { readSnapshot } from "@/features/tasks/snapshot";
import { listKey, toTaskView } from "@/features/tasks/types";
import { appliedSearch, parseSearchParams, searchLimits } from "@/lib/task-search";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { recheckTasks, searchTasks } from "@/server/services/task-search";
import { getTask, listTasks } from "@/server/services/tasks";

const query = z.string().max(20_000);
const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("search"),
    query,
    shown: z.array(z.uuid()).max(searchLimits.exclude),
  }),
  z.strictObject({
    type: z.literal("recheck"),
    query,
    ids: z.array(z.uuid()).max(searchLimits.recheck),
  }),
  z.strictObject({ type: z.literal("task"), id: z.uuid() }),
]);

function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`Tasks could not be searched: ${result.status}`);
  return (result as { value: T }).value;
}

/**
 * The search of an address. The service leaves out what no longer exists, in the
 * same read as the search, so that nothing can disappear in between.
 */
const asked = (text: string) => appliedSearch(parseSearchParams(new URLSearchParams(text)));
const options = { dropUnknown: true };
/** For the IDs of `exclude`. */
const MAX_BODY = 500_000;

async function openTask(id: string): Promise<OpenReply> {
  const result = await getTask("ui", id);
  if (result.status !== "ok") return { task: null, snapshot: await readSnapshot([]) };
  const task = result.value;
  const subtasks = task.parentId ? [] : value(await listTasks("ui", { parentId: task.id }));
  return {
    task: toTaskView(task, subtasks),
    snapshot: await readSnapshot([listKey(task.projectId)]),
  };
}

export const POST = protectedRoute(async (_session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema, MAX_BODY);
  if (refused) return refused;
  if (body.type === "task") return json(await openTask(body.id));

  const search = asked(body.query);
  if (body.type === "recheck") {
    const found = value(
      await recheckTasks("ui", search, body.ids, undefined, undefined, options),
    );
    return json({ ...found, snapshot: await readSnapshot([]) } satisfies RecheckReply);
  }
  const { items, total, nextOffset, dropped } = value(
    await searchTasks("ui", { ...search, exclude: body.shown }, undefined, undefined, options),
  );
  const snapshot = await readSnapshot([]);
  return json({ items, total, nextOffset, dropped, snapshot } satisfies SearchReply);
});

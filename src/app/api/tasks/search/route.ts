// The search view of the browser. POST, although it only reads, so that what the
// user searches for is not part of the address of these requests. A thin
// adapter, the services validate the input.
import { z } from "zod";

import type { OpenReply, RecheckReply, SearchReply } from "@/features/search/types";
import { readSnapshot } from "@/features/tasks/snapshot";
import { listKey, toTaskView } from "@/features/tasks/types";
import { parseSearchParams, searchLimits, withKnownIds } from "@/lib/task-search";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { listProjects } from "@/server/services/projects";
import { listTags } from "@/server/services/tags";
import { recheckTasks, searchTasks } from "@/server/services/task-search";
import { getTask, listTasks } from "@/server/services/tasks";

const query = z.string().max(20_000);
const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("search"),
    query,
    offset: z.int().min(0).max(searchLimits.offset),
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

/** The search of an address, without what no longer exists. */
async function known(text: string) {
  const asked = parseSearchParams(new URLSearchParams(text));
  const projects = value(await listProjects("ui", { includeArchived: true }));
  const tags = value(await listTags("ui"));
  const search = withKnownIds(asked, {
    projectIds: projects.map((project) => project.id),
    tagIds: tags.map((tag) => tag.id),
  });
  const dropped = {
    projects: asked.projects.length - search.projects.length,
    tags: asked.tags.length - search.tags.length,
  };
  return { search, dropped };
}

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
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  if (body.type === "task") return json(await openTask(body.id));

  const { search, dropped } = await known(body.query);
  if (body.type === "recheck") {
    const found = value(await recheckTasks("ui", search, body.ids));
    return json({ ...found, snapshot: await readSnapshot([]) } satisfies RecheckReply);
  }
  const { items, total, nextOffset } = value(
    await searchTasks("ui", { ...search, offset: body.offset }),
  );
  const snapshot = await readSnapshot([]);
  return json({ items, total, nextOffset, dropped, snapshot } satisfies SearchReply);
});

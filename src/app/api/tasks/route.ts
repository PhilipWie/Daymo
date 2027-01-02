// The task views of the browser. A route and no server actions: the browser has
// to be able to give up on a request that gets no answer, and navigation must
// not wait for one. A thin adapter, the services validate the input.
import { z } from "zod";

import { listsSchema, readSnapshot } from "@/features/tasks/snapshot";
import {
  toProjectView,
  toTagView,
  toTaskView,
  listKey,
  type Item,
  type OpenedReply,
  type TaskReply,
  type TaskResult,
} from "@/features/tasks/types";
import { authorOf, type Author } from "@/server/services/actor";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange, versionsOf } from "@/server/change-route";
import { itemIdSchema } from "@/lib/task-input";
import * as projects from "@/server/services/projects";
import type { WriteResult } from "@/server/services/results";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

/** Far more than the longest task with its subtasks needs. */
const MAX_BODY = 500_000;

const bodySchema = z.strictObject({
  type: z.enum([
    "create",
    "update",
    "move",
    "complete",
    "reopen",
    "trash",
    "project-create",
    "project-update",
    "project-move",
    "project-archive",
    "project-unarchive",
    "project-trash",
    "tag-create",
    "tag-rename",
    "tag-delete",
  ]),
  id: z.string().max(100).optional(),
  input: z.unknown().optional(),
  /** The lists to send back with the answer. */
  lists: listsSchema.default([]),
});

async function answer<T>(
  by: Author,
  write: Promise<
    WriteResult<T> & Pick<tasks.CompletionResult, "occurrence" | "seriesEnded" | "ruleUnsupported">
  >,
  view: (value: T) => Item | Promise<Item>,
): Promise<TaskResult> {
  const result = await write;
  switch (result.status) {
    case "ok": {
      const { changeId } = result;
      return {
        status: "ok",
        item: await view(result.value),
        changed: changeId !== null,
        changeId,
        versions: await versionsOf(by, changeId),
        occurrence: result.occurrence,
        seriesEnded: result.seriesEnded,
        ruleUnsupported: result.ruleUnsupported,
      };
    }
    case "conflict":
      return { status: "conflict", current: await view(result.current) };
    case "invalid":
      return { status: "invalid", reason: result.reason, problem: result.problem };
    default:
      return { status: "not_found" };
  }
}

function write(
  by: Author,
  { type, id = "", input }: z.output<typeof bodySchema>,
): Promise<TaskResult> {
  const task = (result: ReturnType<typeof tasks.createTask>) =>
    answer(by, result, async (value) => {
      // The change is made: the answer says so also without the shown date.
      const listed = await tasks.asListed(by, value).catch(() => null);
      return toTaskView(listed?.status === "ok" ? listed.value : value);
    });
  const project = (result: ReturnType<typeof projects.createProject>) =>
    answer(by, result, toProjectView);
  const tag = (result: ReturnType<typeof tags.createTag>) => answer(by, result, toTagView);

  switch (type) {
    case "create":
      return task(tasks.createTask(by, input));
    case "update":
      return task(tasks.updateTask(by, id, input));
    case "move":
      return task(tasks.moveTask(by, id, input));
    case "complete":
      return task(tasks.completeTask(by, id, input));
    case "reopen":
      return task(tasks.reopenTask(by, id, input));
    case "trash":
      return task(tasks.trashTask(by, id, input));
    case "project-create":
      return project(projects.createProject(by, input));
    case "project-update":
      return project(projects.updateProject(by, id, input));
    case "project-move":
      return project(projects.moveProject(by, id, input));
    case "project-archive":
      return project(projects.archiveProject(by, id));
    case "project-unarchive":
      return project(projects.unarchiveProject(by, id));
    case "project-trash":
      return project(projects.trashProject(by, id, input));
    case "tag-create":
      return tag(tags.createTag(by, input));
    case "tag-rename":
      return tag(tags.renameTag(by, id, input));
    case "tag-delete":
      return tag(tags.deleteTag(by, id, input));
  }
}

/**
 * The lists, or with `task` one task with its subtasks, as the task dialog takes
 * it, and its list, in which the dialog finds them.
 */
export const GET = protectedRoute(async (session, request: Request) => {
  const params = new URL(request.url).searchParams;
  if (params.has("task")) {
    const values = params.getAll("task");
    const id = itemIdSchema.safeParse(values.length === 1 ? values[0] : undefined);
    if (!id.success) return json({ error: "invalid" }, 400);
    const by = authorOf(session);
    const task = await tasks.getListedTask(by, id.data);
    if (task.status !== "ok") return json({ status: "not_found" });
    const subtasks = await tasks.listTasks(by, { parentId: id.data });
    if (subtasks.status !== "ok") throw new Error("Subtasks could not be listed");
    const view = toTaskView(task.value, subtasks.value);
    const snapshot = await readSnapshot(session, [listKey(view.projectId)]);
    return json({ task: view, snapshot } satisfies OpenedReply);
  }
  const lists = listsSchema.safeParse(params.getAll("list"));
  if (!lists.success) return json({ error: "invalid" }, 400);
  return json(await readSnapshot(session, lists.data));
});

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema, MAX_BODY);
  if (refused) return refused;
  const result = await write(authorOf(session), body);
  // The change is made. If the lists cannot be read now, the answer still says so.
  const snapshot = await readSnapshot(session, body.lists).catch(() => undefined);
  return json({ result, snapshot } satisfies TaskReply);
});

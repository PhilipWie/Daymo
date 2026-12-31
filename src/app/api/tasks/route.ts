// The task views of the browser. A route and no server actions: the browser has
// to be able to give up on a request that gets no answer, and navigation must
// not wait for one. A thin adapter, the services validate the input.
import { z } from "zod";

import { listsSchema, readSnapshot } from "@/features/tasks/snapshot";
import {
  toProjectView,
  toTagView,
  toTaskView,
  type Item,
  type TaskReply,
  type TaskResult,
} from "@/features/tasks/types";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { changedVersions } from "@/server/services/history";
import * as projects from "@/server/services/projects";
import type { WriteResult } from "@/server/services/results";
import * as tags from "@/server/services/tags";
import { postponeTask } from "@/server/services/time-blocks";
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
    "postpone",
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
  write: Promise<
    WriteResult<T> &
      Pick<tasks.CompletionResult, "nextOccurrence" | "seriesEnded" | "ruleUnsupported">
  >,
  view: (value: T) => Item,
): Promise<TaskResult> {
  const result = await write;
  switch (result.status) {
    case "ok": {
      const { changeId } = result;
      // Without them the page only expects older versions, and asks the user.
      const versions = changeId
        ? await changedVersions("ui", changeId).catch(() => undefined)
        : undefined;
      return {
        status: "ok",
        item: view(result.value),
        changed: changeId !== null,
        changeId,
        versions: versions?.status === "ok" ? versions.value : [],
        nextOccurrence: result.nextOccurrence,
        seriesEnded: result.seriesEnded,
        ruleUnsupported: result.ruleUnsupported,
      };
    }
    case "conflict":
      return { status: "conflict", current: view(result.current) };
    case "invalid":
      return { status: "invalid", reason: result.reason, problem: result.problem };
    default:
      return { status: "not_found" };
  }
}

function write({ type, id = "", input }: z.output<typeof bodySchema>): Promise<TaskResult> {
  const task = (result: ReturnType<typeof tasks.createTask>) =>
    answer(result, (value) => toTaskView(value));
  const project = (result: ReturnType<typeof projects.createProject>) =>
    answer(result, toProjectView);
  const tag = (result: ReturnType<typeof tags.createTag>) => answer(result, toTagView);

  switch (type) {
    case "create":
      return task(tasks.createTask("ui", input));
    case "update":
      return task(tasks.updateTask("ui", id, input));
    case "move":
      return task(tasks.moveTask("ui", id, input));
    case "complete":
      return task(tasks.completeTask("ui", id, input));
    case "reopen":
      return task(tasks.reopenTask("ui", id, input));
    case "postpone":
      return task(postponeTask("ui", id, input));
    case "trash":
      return task(tasks.trashTask("ui", id, input));
    case "project-create":
      return project(projects.createProject("ui", input));
    case "project-update":
      return project(projects.updateProject("ui", id, input));
    case "project-move":
      return project(projects.moveProject("ui", id, input));
    case "project-archive":
      return project(projects.archiveProject("ui", id));
    case "project-unarchive":
      return project(projects.unarchiveProject("ui", id));
    case "project-trash":
      return project(projects.trashProject("ui", id, input));
    case "tag-create":
      return tag(tags.createTag("ui", input));
    case "tag-rename":
      return tag(tags.renameTag("ui", id, input));
    case "tag-delete":
      return tag(tags.deleteTag("ui", id, input));
  }
}

export const GET = protectedRoute(async (_session, request: Request) => {
  const lists = listsSchema.safeParse(new URL(request.url).searchParams.getAll("list"));
  return lists.success ? json(await readSnapshot(lists.data)) : json({ error: "invalid" }, 400);
});

export const POST = protectedRoute(async (_session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema, MAX_BODY);
  if (refused) return refused;
  const result = await write(body);
  // The change is made. If the lists cannot be read now, the answer still says so.
  const snapshot = await readSnapshot(body.lists).catch(() => undefined);
  return json({ result, snapshot } satisfies TaskReply);
});

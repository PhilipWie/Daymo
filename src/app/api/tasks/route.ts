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
import { authorOf, type Author } from "@/server/services/actor";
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
  by: Author,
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
        ? await changedVersions(by, changeId).catch(() => undefined)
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

function write(
  by: Author,
  { type, id = "", input }: z.output<typeof bodySchema>,
): Promise<TaskResult> {
  const task = (result: ReturnType<typeof tasks.createTask>) =>
    answer(by, result, (value) => toTaskView(value));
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
    case "postpone":
      return task(postponeTask(by, id, input));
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

export const GET = protectedRoute(async (session, request: Request) => {
  const lists = listsSchema.safeParse(new URL(request.url).searchParams.getAll("list"));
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

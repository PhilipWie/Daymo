// The trash of the browser. A route for the same reason as `/api/tasks`. A thin
// adapter, the services validate the input.
import { z } from "zod";

import { listsSchema, readSnapshot } from "@/features/tasks/snapshot";
import { inbox } from "@/features/tasks/types";
import { readTrashSnapshot } from "@/features/trash/snapshot";
import {
  parsePages,
  type DeleteResult,
  type RestoreResult,
  type TrashReply,
} from "@/features/trash/types";
import { authorOf, type Author } from "@/server/services/actor";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import * as events from "@/server/services/events";
import * as projects from "@/server/services/projects";
import type { CalendarEvent, Project, Task } from "@/server/services/records";
import type { WriteResult } from "@/server/services/results";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

const kind = z.enum(["task", "project", "event"]);
const id = z.string().max(100);
const mark = z.string().max(100);
const pages = z.int().min(1);
/** The task lists to send back with the answer. */
const lists = listsSchema.default([]);

const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("restore"), kind, id, version: z.int(), pages, lists }),
  z.strictObject({ type: z.literal("delete"), kind, id, mark, pages, lists }),
  z.strictObject({ type: z.literal("empty"), mark, pages, lists }),
]);

function restored(
  result: WriteResult<Task | Project | CalendarEvent> & Pick<tasks.CompletionResult, "nextOccurrence">,
): RestoreResult {
  switch (result.status) {
    case "ok": {
      if (result.changeId === null) return { status: "already" };
      const task = "parentId" in result.value ? result.value : null;
      return {
        status: "restored",
        changeId: result.changeId,
        projectId: task?.projectId ?? null,
        parentId: task?.parentId ?? null,
        nextOccurrence: result.nextOccurrence,
      };
    }
    case "conflict":
      return { status: result.current.deletedAt ? "changed" : "already" };
    case "not_found":
      return { status: "gone" };
    default:
      return { status: "rejected" };
  }
}

function deleted(result: trash.DeleteForGoodResult): DeleteResult {
  switch (result.status) {
    case "ok":
      return { status: "deleted" };
    case "conflict":
      return { status: "changed" };
    case "not_found":
      return { status: "gone" };
    case "invalid":
      if (result.reason === "not_in_trash") return { status: "not_in_trash" };
      return { status: result.reason === "part_of_another_entry" ? "changed" : "rejected" };
    default:
      return { status: "rejected" };
  }
}

const removers = {
  task: trash.deleteTaskForGood,
  project: trash.deleteProjectForGood,
  event: trash.deleteEventForGood,
};
const restorers = {
  task: tasks.restoreTask,
  project: projects.restoreProject,
  event: events.restoreEvent,
};

async function write(by: Author, body: z.output<typeof bodySchema>) {
  if (body.type === "empty") {
    return deleted(await trash.emptyTrash(by, { mark: body.mark }));
  }
  if (body.type === "delete") {
    return deleted(await removers[body.kind](by, body.id, { mark: body.mark }));
  }
  const restore = restorers[body.kind];
  return restored(await restore(by, body.id, { expectedVersion: body.version }));
}

/** The list that the change put something into. Deleting moves what stays to the Inbox. */
function destination(body: z.output<typeof bodySchema>, result: RestoreResult | DeleteResult) {
  if (body.type === "restore" && result.status === "restored") {
    return body.kind === "project" ? body.id : (result.projectId ?? inbox);
  }
  return inbox;
}

export const GET = protectedRoute(async (session, request: Request) => {
  const wanted = parsePages(new URL(request.url).searchParams.get("pages"));
  return json(await readTrashSnapshot(session, wanted));
});

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const result = await write(authorOf(session), body);
  // The change is made. If a list cannot be read now, the answer still says so.
  const reply: TrashReply = {
    result,
    snapshot: await readTrashSnapshot(session, parsePages(body.pages)).catch(() => undefined),
    tasks: await readSnapshot(session, [...body.lists, destination(body, result)]).catch(
      () => undefined,
    ),
  };
  return json(reply);
});

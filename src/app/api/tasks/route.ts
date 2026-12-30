// The task list of the browser. A route and no server actions: the browser has
// to be able to give up on a request that gets no answer, and navigation must
// not wait for one. A thin adapter, the services validate the input.
import { z } from "zod";

import { readSnapshot } from "@/features/tasks/snapshot";
import { toTaskView, type TaskReply, type TaskResult } from "@/features/tasks/types";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import type { Task } from "@/server/services/records";
import type { WriteResult } from "@/server/services/results";
import * as tasks from "@/server/services/tasks";

const bodySchema = z.strictObject({
  type: z.enum(["create", "update", "complete", "reopen", "trash"]),
  id: z.string().max(100).optional(),
  input: z.unknown().optional(),
});

function write({ type, id = "", input }: z.output<typeof bodySchema>) {
  switch (type) {
    case "create":
      return tasks.createTask("ui", input);
    case "update":
      return tasks.updateTask("ui", id, input);
    case "complete":
      return tasks.completeTask("ui", id, input);
    case "reopen":
      return tasks.reopenTask("ui", id, input);
    case "trash":
      return tasks.trashTask("ui", id, input);
  }
}

function answer(result: WriteResult<Task>): TaskResult {
  switch (result.status) {
    case "ok":
      return { status: "ok", task: toTaskView(result.value), changed: result.changeId !== null };
    case "conflict":
      return { status: "conflict", current: toTaskView(result.current) };
    default:
      return { status: result.status };
  }
}

export const GET = protectedRoute(async () => json(await readSnapshot()));

export const POST = protectedRoute(async (_session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const result = answer(await write(body));
  // The change is made. If the list cannot be read now, the answer still says so.
  const snapshot = await readSnapshot().catch(() => undefined);
  return json({ result, snapshot } satisfies TaskReply);
});

"use server";

// Thin adapters: the services validate the input and hold the rules.
import { refresh } from "next/cache";

import { protectedAction } from "@/server/auth/protected";
import type { WriteResult } from "@/server/services/results";
import type { Task } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";

import { toTaskView, type TaskResult } from "./types";

// Not a redirect to the login: the page stays, with what the user typed.
const signedOut = { signedOut: { status: "signed_out" as const } };

function answer(result: WriteResult<Task>): TaskResult {
  // Also after a failure, so that the list shows what the server has.
  refresh();
  switch (result.status) {
    case "ok":
      return { status: "ok", task: toTaskView(result.value), changed: result.changeId !== null };
    case "conflict":
      return { status: "conflict", current: toTaskView(result.current) };
    default:
      return { status: result.status };
  }
}

export const createTask = protectedAction(
  async (_session, input: unknown) => answer(await tasks.createTask("ui", input)),
  signedOut,
);

export const updateTask = protectedAction(
  async (_session, id: string, input: unknown) => answer(await tasks.updateTask("ui", id, input)),
  signedOut,
);

export const completeTask = protectedAction(
  async (_session, id: string) => answer(await tasks.completeTask("ui", id)),
  signedOut,
);

export const reopenTask = protectedAction(
  async (_session, id: string) => answer(await tasks.reopenTask("ui", id)),
  signedOut,
);

export const trashTask = protectedAction(
  async (_session, id: string, input: unknown) => answer(await tasks.trashTask("ui", id, input)),
  signedOut,
);

/** Loads the list again, after a change whose answer never arrived. */
export const reloadTasks = protectedAction(async () => refresh(), { signedOut: undefined });

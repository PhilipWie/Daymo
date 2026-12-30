"use server";

// Thin adapters: the services validate the input and hold the rules.
import { refresh } from "next/cache";

import { protectedAction } from "@/server/auth/protected";
import type { WriteResult } from "@/server/services/results";
import type { Project, Task } from "@/server/services/records";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

import type { DeleteResult, RestoreResult } from "./types";

type Kind = "task" | "project";

// Not a redirect to the login: the page stays and says what happened.
const signedOut = { signedOut: { status: "signed_out" as const } };

function restored(result: WriteResult<Task | Project>): RestoreResult {
  switch (result.status) {
    case "ok": {
      if (result.changeId === null) return { status: "already" };
      const task = "parentId" in result.value ? result.value : null;
      return {
        status: "restored",
        projectId: task?.projectId ?? null,
        parentId: task?.parentId ?? null,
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
      if (result.reason === "not_in_trash") return { status: "restored" };
      return { status: result.reason === "part_of_another_entry" ? "changed" : "rejected" };
    default:
      return { status: "rejected" };
  }
}

export const restoreEntry = protectedAction(
  async (_session, kind: Kind, id: string, version: number) => {
    const restore = kind === "project" ? projects.restoreProject : tasks.restoreTask;
    const result = await restore("ui", id, { expectedVersion: version });
    // Also after a failure, so that the list shows what the server has.
    refresh();
    return restored(result);
  },
  signedOut,
);

export const deleteForGood = protectedAction(
  async (_session, kind: Kind, id: string, mark: string) => {
    const remove = kind === "project" ? trash.deleteProjectForGood : trash.deleteTaskForGood;
    const result = await remove("ui", id, { mark });
    refresh();
    return deleted(result);
  },
  signedOut,
);

export const emptyTrash = protectedAction(async (_session, mark: string) => {
  const result = await trash.emptyTrash("ui", { mark });
  refresh();
  return deleted(result);
}, signedOut);

/** Loads the list again, after a change whose answer never arrived. */
export const reloadTrash = protectedAction(async () => refresh(), { signedOut: undefined });

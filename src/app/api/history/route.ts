// The history of the browser: reading it and undoing a change. A route for the
// same reason as `/api/tasks`. A thin adapter, the services validate the input.
import { z } from "zod";

import { readHistorySnapshot, undoView } from "@/features/history/snapshot";
import { parsePages, type UndoReply, type UndoView } from "@/features/history/types";
import { listsSchema, readSnapshot } from "@/features/tasks/snapshot";
import { inbox, listKey } from "@/features/tasks/types";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import type { Session } from "@/server/services/auth";
import { changedLists, changedVersions } from "@/server/services/history";
import { undoChange } from "@/server/services/undo";

const bodySchema = z.strictObject({
  type: z.literal("undo"),
  changeId: z.string().max(100),
  /** The pages of the history that the browser shows. */
  pages: z.int().min(1),
  /** The task lists to send back with the answer. */
  lists: listsSchema.default([]),
});

/** As many lists as one answer can bring. */
const MAX_LISTS = 4;

async function answer(session: Session, changeId: string): Promise<[UndoView, string | null]> {
  const result = await undoChange("ui", changeId);
  if (result.status !== "ok") return [await undoView(session, result), null];
  const made = result.changeId;
  // Without them the page only expects older versions, and asks the user.
  const versions = made ? await changedVersions("ui", made).catch(() => undefined) : undefined;
  return [
    {
      status: "ok",
      changeId: made,
      versions: versions?.status === "ok" ? versions.value : [],
    },
    made,
  ];
}

/** The lists asked for, and those that the undo changed. */
async function listsAfter(wanted: string[], made: string | null) {
  const changed = made ? await changedLists("ui", made) : undefined;
  const added = changed?.status === "ok" ? changed.value.map(listKey) : [];
  const keys = [...new Set([...wanted, ...added])].slice(0, MAX_LISTS);
  // The list of a project that is in the trash cannot be read.
  const { meta } = await readSnapshot([]);
  const there = new Set([inbox, ...meta.projects.map((project) => project.id)]);
  return readSnapshot(keys.filter((key) => there.has(key)));
}

export const GET = protectedRoute(async (session, request: Request) => {
  const wanted = parsePages(new URL(request.url).searchParams.get("pages"));
  return json(await readHistorySnapshot(session, wanted));
});

// Every outcome of an undo is a normal answer, also a refusal and a conflict.
export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const [result, made] = await answer(session, body.changeId);
  // The change is made. If a list cannot be read now, the answer still says so.
  const reply: UndoReply = {
    result,
    history: await readHistorySnapshot(session, parsePages(body.pages)).catch(() => undefined),
    tasks: await listsAfter(body.lists, made).catch(() => undefined),
  };
  return json(reply);
});

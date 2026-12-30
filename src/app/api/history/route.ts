// The history of the browser: reading a page of it and undoing a change. A route
// for the same reason as `/api/tasks`. A thin adapter, the services validate the
// input.
import { z } from "zod";

import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { listHistory } from "@/server/services/history";
import { undoChange } from "@/server/services/undo";

const bodySchema = z.strictObject({ type: z.literal("undo"), changeId: z.string().max(100) });

/** A missing parameter stays missing. Text that is no number is refused. */
const number = (text: string | null) => (text === null ? undefined : Number(text));

export const GET = protectedRoute(async (_session, request: Request) => {
  const query = new URL(request.url).searchParams;
  const kind = query.get("kind");
  const id = query.get("id");
  const page = await listHistory("ui", {
    before: number(query.get("before")),
    limit: number(query.get("limit")),
    item: kind === null && id === null ? undefined : { kind, id },
  });
  return page.status === "ok" ? json(page.value) : json({ error: "invalid" }, 400);
});

// Every outcome of an undo is a normal answer, also a refusal and a conflict.
export const POST = protectedRoute(async (_session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  return json({ result: await undoChange("ui", body.changeId) });
});

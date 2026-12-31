// The calendar of the browser, to read it again. A route for the same reason as
// `/api/tasks`.
import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { listDueTasksSchema } from "@/lib/event-input";
import { protectedRoute } from "@/server/auth/protected";
import { json } from "@/server/change-route";

export const GET = protectedRoute(async (_session, request: Request) => {
  const params = new URL(request.url).searchParams;
  // A repeated value is refused, not guessed.
  const one = (name: string) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const range = listDueTasksSchema.safeParse({ from: one("from"), to: one("to") });
  if (!range.success) return json({ error: "invalid" }, 400);
  return json(await readCalendarSnapshot(range.data));
});

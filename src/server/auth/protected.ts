import type { Session } from "@/server/services/auth";

import { getSession, requireSession } from "./session";

/**
 * Every server action except the login is wrapped in this. Server actions can be
 * posted to any path, also a public one, so each checks the session itself.
 */
export function protectedAction<Args extends unknown[], Result>(
  action: (session: Session, ...args: Args) => Promise<Result>,
): (...args: Args) => Promise<Result> {
  return async (...args) => action(await requireSession(), ...args);
}

/** The same for route handlers, which answer 401 instead of redirecting. */
export function protectedRoute<Args extends unknown[]>(
  handler: (session: Session, ...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args) => {
    const session = await getSession();
    return session ? handler(session, ...args) : unauthorized();
  };
}

function unauthorized() {
  return Response.json(
    { error: "unauthorized" },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

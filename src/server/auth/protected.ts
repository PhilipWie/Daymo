import type { Session } from "@/server/services/auth";

import { getSession, requireSession } from "./session";

/**
 * Every server action except the login is wrapped in this. Server actions can be
 * posted to any path, also a public one, so each checks the session itself.
 *
 * Without a session it redirects to the login. An action whose caller has to stay
 * on the page, for example to keep what the user typed, gives `signedOut`, which
 * is returned instead.
 */
export function protectedAction<Args extends unknown[], Result, SignedOut = never>(
  action: (session: Session, ...args: Args) => Promise<Result>,
  options?: { signedOut: SignedOut },
): (...args: Args) => Promise<Result | SignedOut> {
  return async (...args) => {
    if (!options) return action(await requireSession(), ...args);
    const session = await getSession();
    return session ? action(session, ...args) : options.signedOut;
  };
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

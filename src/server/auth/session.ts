import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { findSession, type NewSession, type Session } from "@/server/services/auth";

import { sessionCookieName, sessionCookieOptions } from "./cookie";
import { loginPath } from "./next-path";
import { requestPathHeader } from "./public-paths";

export async function getSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(sessionCookieName)?.value;
}

const lookUp = cache((token: string) => findSession("ui", token));

/** The session of the current request, or `null`. */
export async function getSession(): Promise<Session | null> {
  const token = await getSessionToken();
  return token ? lookUp(token) : null;
}

/**
 * The session, or a redirect to the login. Every protected page calls this
 * itself: a layout does not run again on navigation, and the proxy only looks at
 * whether there is a cookie.
 */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(loginPath((await headers()).get(requestPathHeader)));
  return session;
}

/** Only in server actions and route handlers, which can set cookies. */
export async function setSessionCookie({
  token,
  expiresAt,
}: Pick<NewSession, "token" | "expiresAt">): Promise<void> {
  (await cookies()).set(sessionCookieName, token, {
    ...sessionCookieOptions,
    expires: expiresAt,
  });
}

export async function deleteSessionCookie(): Promise<void> {
  // Not `delete()`: browsers ignore a `__Host-` cookie without `Secure`.
  (await cookies()).set(sessionCookieName, "", { ...sessionCookieOptions, maxAge: 0 });
}

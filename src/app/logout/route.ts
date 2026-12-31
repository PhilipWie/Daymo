// The logout is a plain form post, so that the browser loads a new document and
// nothing of the old page stays in memory. An expired session does not come here:
// it leads to the login softly, and input survives.
import { isSameOrigin } from "@/server/auth/origin";
import { deleteSessionCookie, getSession } from "@/server/auth/session";
import { logout } from "@/server/services/auth";

// Relative: behind a proxy, the app does not know its public address.
const seeOther = (location: string, headers?: Record<string, string>) =>
  new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", ...headers },
  });

export async function POST(request: Request): Promise<Response> {
  // Before the cookie: another site must not log the user out.
  if (!isSameOrigin(request)) {
    return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const session = await getSession();
    if (session) await logout(session);
  } catch (error) {
    // The services leave no details of a query in their errors.
    console.error(`Logout failed: ${(error as Error).message}`);
    // The session has not ended, so the cookie stays.
    return seeOther("/settings?logout=failed");
  }
  await deleteSessionCookie();

  // `Clear-Site-Data` also drops the old page from the back/forward cache, where
  // supported. Not `"storage"`, which would remove the service worker and its
  // offline page.
  return seeOther("/login", { "Clear-Site-Data": '"cache"' });
}

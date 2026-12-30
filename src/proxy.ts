// The first gate: nobody without a session cookie gets past it, except to the
// public paths. It does not check the cookie. Pages, actions and route handlers
// do that themselves against the database.
//
// Server action requests of pages pass without a cookie: the browser cannot follow
// a redirect from here, for example after a logout in another tab. Every action
// checks the session itself and redirects in a way that works.
//
// It also sets the content security policy of each response. The other security
// headers come from `next.config.ts`.
import { randomBytes } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { sessionCookieName } from "@/server/auth/cookie";
import { loginPath } from "@/server/auth/next-path";
import { publicPaths, requestPathHeader } from "@/server/auth/public-paths";
import { offlinePage } from "@/server/pwa/offline-page";
import { offlinePath } from "@/server/pwa/service-worker";
import { contentSecurityPolicy, offlineContentSecurityPolicy } from "@/server/security-headers";

const offlinePolicy = offlineContentSecurityPolicy(offlinePage);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const policy =
    pathname === offlinePath
      ? offlinePolicy
      : contentSecurityPolicy(
          randomBytes(16).toString("base64"),
          process.env.NODE_ENV === "development",
        );

  const response = answer(request, policy);
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

function answer(request: NextRequest, policy: string): Response {
  const { pathname, search } = request.nextUrl;

  if (!publicPaths.includes(pathname) && !request.cookies.get(sessionCookieName)?.value) {
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return Response.json(
        { error: "unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!(request.method === "POST" && request.headers.has("next-action"))) {
      // 303, so that a form posted after a logout becomes a plain visit.
      return NextResponse.redirect(new URL(loginPath(`${pathname}${search}`), request.url), 303);
    }
  }

  const headers = new Headers(request.headers);
  // Replaces whatever the client sent.
  headers.set(requestPathHeader, `${pathname}${search}`);
  // Where Next.js takes the nonce from.
  headers.set("Content-Security-Policy", policy);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Only the files of the build are left out.
  matcher: ["/((?!_next/static|_next/image|_next/webpack-hmr).*)"],
};

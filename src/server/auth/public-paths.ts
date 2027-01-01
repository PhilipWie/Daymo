// Everything else needs a session. Used by the proxy and checked by
// `protection.test.ts`. Add a path here only if it must work without a login.
export const publicPaths: readonly string[] = [
  "/login",
  // Without a session too, so that the logout with an expired or missing one leads
  // to the login, not to an error or to `/login?next=/logout`. It checks the
  // origin itself.
  "/logout",
  "/api/health",
  // For agents, which have no session. It accepts an API token only and checks it
  // itself, see `server/mcp/endpoint.ts`.
  "/mcp",
  // For installing the app and for the offline page. Browsers fetch these without
  // a session, and they contain nothing about the user.
  "/manifest.webmanifest",
  "/sw.js",
  "/offline",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

/** The request header in which the proxy passes the requested page to the server. */
export const requestPathHeader = "x-daymo-path";

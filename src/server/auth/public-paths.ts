// Everything else needs a session. Used by the proxy and checked by
// `protection.test.ts`. Add a path here only if it must work without a login.
export const publicPaths: readonly string[] = [
  "/login",
  "/api/health",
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

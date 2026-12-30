// Everything else needs a session. Used by the proxy and checked by
// `protection.test.ts`. Add a path here only if it must work without a login.
export const publicPaths: readonly string[] = ["/login", "/api/health"];

/** The request header in which the proxy passes the requested page to the server. */
export const requestPathHeader = "x-daymo-path";

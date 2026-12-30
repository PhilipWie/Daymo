// Also used by the proxy, so this must not import `next/headers`.

// Development runs on plain HTTP, where browsers reject `Secure` cookies.
const secure = process.env.NODE_ENV === "production";

export const sessionCookieName = secure ? "__Host-daymo-session" : "daymo-session";

/** No `domain`, so the cookie stays on this host. The prefix requires all of this. */
export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure,
  path: "/",
} as const;

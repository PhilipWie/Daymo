import { cookies } from "next/headers";

/** Stores a display preference, such as the language or the theme, for a year. */
export async function setPreferenceCookie(name: string, value: string): Promise<void> {
  (await cookies()).set(name, value, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    // Readable by scripts, because the global error page has no server to ask.
    httpOnly: false,
    // Not `secure`: the value is not sensitive, and Safari may drop such a cookie
    // on http://127.0.0.1.
  });
}

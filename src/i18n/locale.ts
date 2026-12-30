import { cookies } from "next/headers";

import { localeCookieName, parseLocale, type Locale } from "@/lib/locale";
import { sessionCookieName } from "@/server/auth/cookie";
import { getSession } from "@/server/auth/session";

/** The language of the current request: from the user's settings, or the cookie. */
export async function getUserLocale(): Promise<Locale> {
  const store = await cookies();
  if (store.has(sessionCookieName)) {
    try {
      const session = await getSession();
      if (session) return session.locale;
    } catch {
      // Without the database, the error page still needs a language. The page
      // itself fails on its own check.
    }
  }
  return parseLocale(store.get(localeCookieName)?.value);
}

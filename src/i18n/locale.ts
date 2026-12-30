import { cookies } from "next/headers";

import { localeCookieName, parseLocale, type Locale } from "@/lib/locale";

/** The language of the current request. Issue #7 reads it from the user's settings. */
export async function getUserLocale(): Promise<Locale> {
  return parseLocale((await cookies()).get(localeCookieName)?.value);
}

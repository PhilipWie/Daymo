import { cookies } from "next/headers";

import { parseTheme, themeCookieName, type Theme } from "@/lib/theme";

/** The theme of the current request. */
export async function getUserTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(themeCookieName)?.value);
}

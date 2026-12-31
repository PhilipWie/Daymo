import { cookies } from "next/headers";

import {
  colorCookieName,
  parseColorSet,
  parseTheme,
  themeCookieName,
  type ColorSet,
  type Theme,
} from "@/lib/theme";

/** The theme of the current request. */
export async function getUserTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(themeCookieName)?.value);
}

/** The colour set of the current request. */
export async function getUserColorSet(): Promise<ColorSet> {
  return parseColorSet((await cookies()).get(colorCookieName)?.value);
}

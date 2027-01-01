// Also imported by the global error page, so it must stay free of server code and Zod.
export const themes = ["light", "dark", "system"] as const;

export type Theme = (typeof themes)[number];

export const defaultTheme: Theme = "system";

export const themeCookieName = "daymo-theme";

/** The colour sets of `globals.css`. */
export const colorSets = ["green", "blue", "purple", "red", "orange", "grey"] as const;

export type ColorSet = (typeof colorSets)[number];

export const defaultColorSet: ColorSet = "green";

export const colorCookieName = "daymo-color";

type SchemeColors = Readonly<Record<"light" | "dark", string>>;

/** The page background of each set and theme, for the browser's own UI. Same as in `globals.css`. */
export const themeColors: Record<ColorSet, SchemeColors> = {
  green: { light: "#f1f5f2", dark: "#0e1613" },
  blue: { light: "#f2f4f7", dark: "#10151a" },
  purple: { light: "#f5f3f7", dark: "#151319" },
  red: { light: "#f7f3f3", dark: "#191314" },
  orange: { light: "#f7f3f0", dark: "#19130f" },
  grey: { light: "#f3f4f4", dark: "#131516" },
};

/** The header of a page on phones, in the colour of the navigation. */
export const navColors: Record<ColorSet, SchemeColors> = {
  green: { light: "#113528", dark: "#0a110e" },
  blue: { light: "#1b304a", dark: "#0b1016" },
  purple: { light: "#352949", dark: "#110e15" },
  red: { light: "#4b222d", dark: "#160d0f" },
  orange: { light: "#472712", dark: "#150e0a" },
  grey: { light: "#2a2f35", dark: "#0f1011" },
};

/**
 * The colour of the browser's own UI, such as the status bar. On phones it
 * continues the header of the pages, or the white page if that one is `plain`.
 * The browser takes the first that matches.
 */
export function themeColorEntries(theme: Theme, color: ColorSet, { plain = false } = {}) {
  const phone = "(max-width: 47.99rem)";
  const plainColors = { light: "#ffffff", dark: themeColors[color].dark };
  const of = (scheme: "light" | "dark", colors: SchemeColors, media = "") =>
    theme === "system"
      ? { media: `${media && `${media} and `}(prefers-color-scheme: ${scheme})`, color: colors[scheme] }
      : { media: media || "all", color: colors[theme] };
  const schemes = theme === "system" ? (["light", "dark"] as const) : ([theme] as const);
  return [
    ...schemes.map((scheme) => of(scheme, plain ? plainColors : navColors[color], phone)),
    ...schemes.map((scheme) => of(scheme, themeColors[color])),
  ];
}

/** Returns `value` if it is a theme, and the default theme otherwise. */
export function parseTheme(value: unknown): Theme {
  return themes.find((theme) => theme === value) ?? defaultTheme;
}

/** Returns `value` if it is a colour set, and the default set otherwise. */
export function parseColorSet(value: unknown): ColorSet {
  return colorSets.find((color) => color === value) ?? defaultColorSet;
}

function cookieValue(cookies: string, name: string): string | undefined {
  const prefix = `${name}=`;
  const entry = cookies.split("; ").find((cookie) => cookie.startsWith(prefix));
  return entry?.slice(prefix.length);
}

/** The theme in a `document.cookie` string. */
export function parseThemeCookie(cookies: string): Theme {
  return parseTheme(cookieValue(cookies, themeCookieName));
}

/** The colour set in a `document.cookie` string. */
export function parseColorCookie(cookies: string): ColorSet {
  return parseColorSet(cookieValue(cookies, colorCookieName));
}

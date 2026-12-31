// Also imported by the global error page, so it must stay free of server code and Zod.
export const themes = ["light", "dark", "system"] as const;

export type Theme = (typeof themes)[number];

export const defaultTheme: Theme = "system";

export const themeCookieName = "daymo-theme";

/** The page background of each theme, for the browser's own UI. Same as in `globals.css`. */
export const themeColors = { light: "#f1f5f2", dark: "#0e1613" } as const;

/** The header of a page on phones, in the colour of the navigation. */
export const navColors = { light: "#113528", dark: "#0a110e" } as const;

/**
 * The colour of the browser's own UI, such as the status bar. On phones it
 * continues the header of the pages. The browser takes the first that matches.
 */
export function themeColorEntries(theme: Theme) {
  const phone = "(max-width: 47.99rem)";
  const of = (scheme: "light" | "dark", colors: typeof themeColors | typeof navColors, media = "") =>
    theme === "system"
      ? { media: `${media && `${media} and `}(prefers-color-scheme: ${scheme})`, color: colors[scheme] }
      : { media: media || "all", color: colors[theme] };
  const schemes = theme === "system" ? (["light", "dark"] as const) : ([theme] as const);
  return [
    ...schemes.map((scheme) => of(scheme, navColors, phone)),
    ...schemes.map((scheme) => of(scheme, themeColors)),
  ];
}

/** Returns `value` if it is a theme, and the default theme otherwise. */
export function parseTheme(value: unknown): Theme {
  return themes.find((theme) => theme === value) ?? defaultTheme;
}

/** The theme in a `document.cookie` string. */
export function parseThemeCookie(cookies: string): Theme {
  const prefix = `${themeCookieName}=`;
  const entry = cookies.split("; ").find((cookie) => cookie.startsWith(prefix));
  return parseTheme(entry?.slice(prefix.length));
}

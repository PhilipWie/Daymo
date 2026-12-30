// Also imported by the global error page, so it must stay free of server code and Zod.
export const themes = ["light", "dark", "system"] as const;

export type Theme = (typeof themes)[number];

export const defaultTheme: Theme = "system";

export const themeCookieName = "daymo-theme";

/** The page background of each theme, for the browser's own UI. Same as in `globals.css`. */
export const themeColors = { light: "#faf9f7", dark: "#171614" } as const;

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

// Also imported by the database schema, which drizzle-kit loads without path aliases,
// and by the global error page. Keep it free of dependencies, so that none of them
// ends up in the browser. Server code validates input with `z.enum(locales)`.

export const locales = ["de", "en"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "de";

/** Each language named in its own language, so these are not translated. */
export const localeNames: Record<Locale, string> = { de: "Deutsch", en: "English" };

export const localeCookieName = "daymo-locale";

/** Returns `value` if it is a supported locale, and the default locale otherwise. */
export function parseLocale(value: unknown): Locale {
  return locales.find((locale) => locale === value) ?? defaultLocale;
}

/** The language chosen in a cookie string such as `document.cookie`. */
export function parseLocaleCookie(cookies: string): Locale {
  const prefix = `${localeCookieName}=`;
  const entry = cookies.split("; ").find((cookie) => cookie.startsWith(prefix));
  return parseLocale(entry?.slice(prefix.length));
}

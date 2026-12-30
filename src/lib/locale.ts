// Also imported by the database schema, which drizzle-kit loads without path aliases.
import { z } from "zod";

export const locales = ["de", "en"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "de";

export const localeSchema = z.enum(locales);

/** Each language named in its own language, so these are not translated. */
export const localeNames: Record<Locale, string> = { de: "Deutsch", en: "English" };

export const localeCookieName = "daymo-locale";

/** Returns `value` if it is a supported locale, and the default locale otherwise. */
export function parseLocale(value: unknown): Locale {
  return localeSchema.catch(defaultLocale).parse(value);
}

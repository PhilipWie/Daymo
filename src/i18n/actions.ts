"use server";

import { z } from "zod";

import { localeCookieName, locales } from "@/lib/locale";
import { protectedAction } from "@/server/auth/protected";
import { setPreferenceCookie } from "@/server/preference-cookie";
import { setUserLocale } from "@/server/services/user-settings";

const localeSchema = z.enum(locales);

export const setLocale = protectedAction(async (session, formData: FormData): Promise<void> => {
  const locale = localeSchema.safeParse(formData.get("locale"));
  if (!locale.success) return;

  await setUserLocale(session, locale.data);
  // For the login and error pages, which have no user.
  await setPreferenceCookie(localeCookieName, locale.data);
});

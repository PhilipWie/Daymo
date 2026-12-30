"use server";

import { z } from "zod";

import { localeCookieName, locales } from "@/lib/locale";
import { setPreferenceCookie } from "@/server/preference-cookie";

const localeSchema = z.enum(locales);

export async function setLocale(formData: FormData): Promise<void> {
  const locale = localeSchema.safeParse(formData.get("locale"));
  if (!locale.success) return;

  await setPreferenceCookie(localeCookieName, locale.data);
}

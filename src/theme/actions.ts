"use server";

import { z } from "zod";

import { themeCookieName, themes } from "@/lib/theme";
import { setPreferenceCookie } from "@/server/preference-cookie";

const themeSchema = z.enum(themes);

export async function setTheme(formData: FormData): Promise<void> {
  const theme = themeSchema.safeParse(formData.get("theme"));
  if (!theme.success) return;

  await setPreferenceCookie(themeCookieName, theme.data);
}

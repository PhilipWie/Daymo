"use server";

import { z } from "zod";

import { themeCookieName, themes } from "@/lib/theme";
import { protectedAction } from "@/server/auth/protected";
import { setPreferenceCookie } from "@/server/preference-cookie";

const themeSchema = z.enum(themes);

export const setTheme = protectedAction(async (_session, formData: FormData): Promise<void> => {
  const theme = themeSchema.safeParse(formData.get("theme"));
  if (!theme.success) return;

  await setPreferenceCookie(themeCookieName, theme.data);
});

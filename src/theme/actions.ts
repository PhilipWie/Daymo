"use server";

import { z } from "zod";

import { colorCookieName, colorSets, themeCookieName, themes } from "@/lib/theme";
import { protectedAction } from "@/server/auth/protected";
import { setPreferenceCookie } from "@/server/preference-cookie";

const themeSchema = z.enum(themes);
const colorSchema = z.enum(colorSets);

export const setTheme = protectedAction(async (_session, formData: FormData): Promise<void> => {
  const theme = themeSchema.safeParse(formData.get("theme"));
  if (!theme.success) return;

  await setPreferenceCookie(themeCookieName, theme.data);
});

export const setColorSet = protectedAction(async (_session, formData: FormData): Promise<void> => {
  const color = colorSchema.safeParse(formData.get("color"));
  if (!color.success) return;

  await setPreferenceCookie(colorCookieName, color.data);
});

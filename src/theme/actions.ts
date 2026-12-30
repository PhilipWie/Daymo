"use server";

import { cookies } from "next/headers";
import { z } from "zod";

import { themeCookieName, themes } from "@/lib/theme";

const themeSchema = z.enum(themes);

export async function setTheme(formData: FormData): Promise<void> {
  const theme = themeSchema.safeParse(formData.get("theme"));
  if (!theme.success) return;

  (await cookies()).set(themeCookieName, theme.data, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    // Readable by scripts, because the global error page has no server to ask.
    httpOnly: false,
    // Not `Secure`: the value is not sensitive, and Safari may drop it on http://127.0.0.1.
  });
}

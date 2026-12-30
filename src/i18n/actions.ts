"use server";

import { cookies } from "next/headers";

import { localeCookieName, localeSchema } from "@/lib/locale";

export async function setLocale(formData: FormData): Promise<void> {
  const locale = localeSchema.safeParse(formData.get("locale"));
  if (!locale.success) return;

  (await cookies()).set(localeCookieName, locale.data, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    // Readable by scripts, because the global error page has no server to ask.
    httpOnly: false,
    // Not `secure`: the value is not sensitive, and Safari may drop such a cookie
    // on http://127.0.0.1.
  });
}

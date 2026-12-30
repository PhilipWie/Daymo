"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { localeCookieName } from "@/lib/locale";
import { safeNextPath } from "@/server/auth/next-path";
import { getSessionToken, setSessionCookie } from "@/server/auth/session";
import { setPreferenceCookie } from "@/server/preference-cookie";
import { login as logIn } from "@/server/services/auth";
import { logUnusableInput } from "@/server/services/login-log";

// Only bounds the work. The rules for usernames and passwords apply when they are set.
const credentialsSchema = z.object({
  username: z.string().max(1000),
  password: z.string().max(1000),
});

export type LoginState = {
  /** Counts the submissions, so that the same error is announced again. */
  attempt: number;
  username: string;
  error?: { kind: "invalid" } | { kind: "limited"; minutes: number };
};

// The only action without a session.
export async function login(previous: LoginState, formData: FormData): Promise<LoginState> {
  const attempt = (Number(previous?.attempt) || 0) + 1;
  const credentials = credentialsSchema.safeParse(Object.fromEntries(formData));
  if (!credentials.success) {
    logUnusableInput("login");
    return { attempt, username: "", error: { kind: "invalid" } };
  }

  const result = await logIn("ui", {
    ...credentials.data,
    previousToken: await getSessionToken(),
  });
  if (result.status !== "ok") {
    const error =
      result.status === "limited"
        ? ({ kind: "limited", minutes: result.retryInMinutes } as const)
        : ({ kind: "invalid" } as const);
    return { attempt, username: credentials.data.username, error };
  }

  await setSessionCookie(result);
  await setPreferenceCookie(localeCookieName, result.locale);
  redirect(safeNextPath(formData.get("next")));
}

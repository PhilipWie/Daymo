"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { newPasswordSchema } from "@/lib/credentials";
import { protectedAction } from "@/server/auth/protected";
import { deleteSessionCookie, setSessionCookie } from "@/server/auth/session";
import * as auth from "@/server/services/auth";
import { logUnusableInput } from "@/server/services/login-log";
import { setUserTimeZone } from "@/server/services/user-settings";

const passwordSchema = z.object({
  currentPassword: z.string().max(1000),
  newPassword: z.string().max(1000),
  repeatedPassword: z.string().max(1000),
});

export type PasswordState = {
  attempt: number;
  result?:
    | { kind: "changed" | "wrongPassword" | "invalidPassword" | "mismatch" }
    | { kind: "limited"; minutes: number };
};

export const changePassword = protectedAction(
  async (session, previous: PasswordState, formData: FormData): Promise<PasswordState> => {
    const attempt = (Number(previous?.attempt) || 0) + 1;
    const state = (result: PasswordState["result"]) => ({ attempt, result });

    const input = passwordSchema.safeParse(Object.fromEntries(formData));
    if (!input.success) {
      logUnusableInput("password change");
      return state({ kind: "invalidPassword" });
    }
    // A new password that breaks the rules is no failed attempt: nothing was checked.
    if (!newPasswordSchema.safeParse(input.data.newPassword).success) {
      return state({ kind: "invalidPassword" });
    }
    const { currentPassword, newPassword, repeatedPassword } = input.data;
    if (newPassword !== repeatedPassword) return state({ kind: "mismatch" });

    const result = await auth.changePassword(session, { currentPassword, newPassword });
    switch (result.status) {
      case "invalid":
        return state({ kind: "wrongPassword" });
      case "limited":
        return state({ kind: "limited", minutes: result.retryInMinutes });
      case "ended":
        await deleteSessionCookie();
        redirect("/login");
      case "ok":
        await setSessionCookie(result);
        return state({ kind: "changed" });
    }
  },
);

export const logoutOtherDevices = protectedAction(
  async (session, previous: number): Promise<number> => {
    await auth.logoutOtherDevices(session);
    // A new number for each run, so that the confirmation appears again.
    return (Number(previous) || 0) + 1;
  },
);

export const logout = protectedAction(async (session): Promise<void> => {
  await auth.logout(session);
  await deleteSessionCookie();
  redirect("/login");
});

export const setTimeZone = protectedAction(
  async (session, saved: number, formData: FormData): Promise<number> => {
    if (!(await setUserTimeZone(session, formData.get("timeZone")))) return 0;
    refresh();
    // A new number for each run, so that the confirmation appears again.
    return (Number(saved) || 0) + 1;
  },
);

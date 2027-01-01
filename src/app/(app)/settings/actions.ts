"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { currentPasswordMaxLength, newPasswordSchema } from "@/lib/credentials";
import { protectedAction } from "@/server/auth/protected";
import { deleteSessionCookie, setSessionCookie } from "@/server/auth/session";
import { createApiToken, revokeApiToken, type CreateApiTokenResult } from "@/server/services/api-tokens";
import * as auth from "@/server/services/auth";
import { logUnusableInput } from "@/server/services/login-log";
import { setUserTimeZone } from "@/server/services/user-settings";

const passwordSchema = z.object({
  currentPassword: z.string().max(currentPasswordMaxLength),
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

export type TimeZoneState = { attempt: number; saved?: boolean };

export const setTimeZone = protectedAction(
  async (session, previous: TimeZoneState, formData: FormData): Promise<TimeZoneState> => {
    const saved = await setUserTimeZone(session, formData.get("timeZone"));
    if (saved) refresh();
    // A new number for each run, so that the message appears again.
    return { attempt: (Number(previous?.attempt) || 0) + 1, saved };
  },
);

/** The answer holds the new token. It is not kept anywhere else. */
export const createToken = protectedAction(
  async (
    session,
    input: unknown,
  ): Promise<Exclude<CreateApiTokenResult, { status: "ended" }>> => {
    const result = await createApiToken(session, input);
    if (result.status === "ended") {
      await deleteSessionCookie();
      redirect("/login");
    }
    if (result.status === "ok") refresh();
    return result;
  },
);

export const revokeToken = protectedAction(async (session, id: unknown): Promise<boolean> => {
  const revoked = await revokeApiToken(session, id);
  // Also for an unknown one: the list on screen is out of date then.
  refresh();
  return revoked;
});

"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { changePassword, type PasswordState } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Notification } from "@/components/ui/notification";
import { TextField } from "@/components/ui/text-field";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { passwordLength } from "@/lib/credentials";

const initialState: PasswordState = { attempt: 0 };

export function PasswordForm({ username }: { username: string }) {
  const t = useTranslations("Account");
  const [state, action, pending] = useActionState(changePassword, initialState);
  const [dismissed, setDismissed] = useState(0);
  const { result } = state;

  const wrong = result?.kind === "wrongPassword" ? t("wrongPassword") : undefined;
  const invalid =
    result?.kind === "invalidPassword" ? t("invalidPassword", passwordLength) : undefined;
  const mismatch = result?.kind === "mismatch" ? t("mismatch") : undefined;
  const limited = result?.kind === "limited" ? t("limited", { minutes: result.minutes }) : "";
  const announcement = useAnnouncement(
    wrong ?? invalid ?? mismatch ?? limited,
    state.attempt,
  );
  const changed = result?.kind === "changed" && dismissed !== state.attempt;

  return (
    <section aria-labelledby="password-heading">
      <h2 id="password-heading" className="mb-2 font-display text-xl font-semibold">
        {t("changePassword")}
      </h2>
      <form action={action} className="flex max-w-sm flex-col items-start gap-4">
        {/* Tells password managers which account the new password belongs to. */}
        <input type="text" autoComplete="username" value={username} readOnly className="hidden" />
        <div className="flex w-full flex-col gap-4">
          <TextField
            label={t("currentPassword")}
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
            error={wrong}
          />
          <TextField
            label={t("newPassword")}
            name="newPassword"
            type="password"
            autoComplete="new-password"
            required
            hint={t("passwordHint", passwordLength)}
            error={invalid}
          />
          <TextField
            label={t("repeatPassword")}
            name="repeatedPassword"
            type="password"
            autoComplete="new-password"
            required
            error={mismatch}
          />
        </div>
        {limited && <p className="text-danger-ink">{limited}</p>}
        <p role="alert" className="sr-only">
          {announcement}
        </p>
        <Button type="submit" pending={pending}>
          {t("changePassword")}
        </Button>
      </form>
      <Notification
        message={changed ? { id: state.attempt, text: t("passwordChanged") } : null}
        onDismiss={() => setDismissed(state.attempt)}
      />
    </section>
  );
}

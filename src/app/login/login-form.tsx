"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useAnnouncement } from "@/components/ui/use-announcement";

import { login, type LoginState } from "./actions";

const initialState: LoginState = { attempt: 0, username: "" };

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations("Login");
  const [state, action, pending] = useActionState(login, initialState);
  const errorId = useId();
  const message = !state.error
    ? ""
    : state.error.kind === "limited"
      ? t("limited", { minutes: state.error.minutes })
      : t("invalid");
  const announcement = useAnnouncement(message, state.attempt);
  // The error belongs to both fields, so that it does not tell which one was wrong.
  const invalid = state.error?.kind === "invalid";
  const field = {
    "aria-describedby": message ? errorId : undefined,
    "aria-invalid": invalid || undefined,
    required: true,
  };

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <TextField
        {...field}
        label={t("username")}
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={state.username}
      />
      <TextField
        {...field}
        label={t("password")}
        name="password"
        type="password"
        autoComplete="current-password"
      />
      {message && (
        <p id={errorId} className="text-danger-ink">
          {message}
        </p>
      )}
      <p role="alert" className="sr-only">
        {announcement}
      </p>
      <Button type="submit" pending={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}

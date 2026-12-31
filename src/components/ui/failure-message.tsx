"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

type Props = {
  failure: string;
  /** It failed because the session has ended: the way to sign in again. */
  signedOut?: boolean;
};

/** Why the last attempt of a dialog did not work. */
export function FailureMessage({ failure, signedOut }: Props) {
  const t = useTranslations("Tasks");

  return (
    <p role="alert" className="flex gap-2 rounded-control border border-danger-ink bg-surface p-3">
      <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
      <span className="min-w-0 break-words">
        {failure}
        {signedOut && (
          <>
            {" "}
            <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
              {t("loginAgain")}
            </a>
          </>
        )}
      </span>
    </p>
  );
}

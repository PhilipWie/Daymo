"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";

/** The content of the error pages. */
export function ErrorContent({ retry }: { retry: () => void }) {
  const t = useTranslations("Error");

  return (
    <ErrorState
      headingLevel={1}
      title={t("title")}
      description={t("description")}
      action={<Button onClick={retry}>{t("retry")}</Button>}
    />
  );
}

/** An error page without the app shell. */
export function ErrorView({ retry }: { retry: () => void }) {
  return (
    <main className="px-4">
      <ErrorContent retry={retry} />
    </main>
  );
}

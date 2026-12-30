"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";

/** The content of the error pages. */
export function ErrorContent({ retry }: { retry: () => void }) {
  const t = useTranslations("Error");
  const heading = useRef<HTMLHeadingElement>(null);

  // The page that had the focus is gone.
  useEffect(() => heading.current?.focus(), []);

  return (
    <ErrorState
      headingLevel={1}
      headingRef={heading}
      title={t("title")}
      description={t("description")}
      action={<Button onClick={retry}>{t("retry")}</Button>}
    />
  );
}

/** An error page without the app shell. */
export function ErrorView({ retry }: { retry: () => void }) {
  return (
    <main className="pr-[calc(1rem+env(safe-area-inset-right))] pl-[calc(1rem+env(safe-area-inset-left))]">
      <ErrorContent retry={retry} />
    </main>
  );
}

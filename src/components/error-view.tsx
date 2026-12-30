"use client";

import { useTranslations } from "next-intl";

/** The content of both error pages. */
export function ErrorView({ retry }: { retry: () => void }) {
  const t = useTranslations("Error");

  return (
    <main className="p-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p>{t("description")}</p>
      <button type="button" onClick={retry} className="min-h-11 cursor-pointer underline">
        {t("retry")}
      </button>
    </main>
  );
}

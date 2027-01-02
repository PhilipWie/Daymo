"use client";

import { useTranslations } from "next-intl";

import { ErrorContent } from "@/components/error-view";
import { ListsTitle } from "@/components/shell/lists-title";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";

// Keeps the navigation when a page fails.
export default function ErrorPage({ retry }: { retry: () => void }) {
  const t = useTranslations("Tasks");
  return (
    <>
      {/* What the header of the page has. The title is in the card. */}
      <div className="mb-6 flex min-h-12 items-center justify-between gap-3 font-display text-xl font-semibold">
        <ListsTitle name={t("title")} />
        <HeaderQuickAdd />
      </div>
      <ErrorContent retry={retry} />
    </>
  );
}

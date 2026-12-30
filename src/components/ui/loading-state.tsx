"use client";

import { useTranslations } from "next-intl";

import { Spinner } from "./spinner";
import { useAnnouncement } from "./use-announcement";

export function LoadingState() {
  const t = useTranslations("Common");
  const announcement = useAnnouncement(t("loading"), null);

  return (
    <div className="flex items-center justify-center gap-3 py-16 text-muted">
      <Spinner />
      <p aria-hidden="true">{t("loading")}</p>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

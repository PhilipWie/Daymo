import { Calendar } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/ui/empty-state";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Calendar");
  return { title: t("title") };
}

export default async function CalendarPage() {
  await requireSession();
  const t = await getTranslations("Calendar");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <EmptyState icon={Calendar} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

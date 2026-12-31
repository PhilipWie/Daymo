import { Calendar } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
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
      <PageHeader>{t("title")}</PageHeader>
      <EmptyState icon={Calendar} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

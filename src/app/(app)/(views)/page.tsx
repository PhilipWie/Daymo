import { Sun } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/ui/empty-state";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Today");
  return { title: t("title") };
}

export default async function TodayPage() {
  await requireSession();
  const t = await getTranslations("Today");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <EmptyState icon={Sun} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

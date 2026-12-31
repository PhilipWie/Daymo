import { Timer } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Focus");
  return { title: t("title") };
}

export default async function FocusPage() {
  await requireSession();
  const t = await getTranslations("Focus");

  return (
    <>
      <PageHeader>{t("title")}</PageHeader>
      <EmptyState icon={Timer} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

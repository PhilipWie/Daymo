import { Timer } from "lucide-react";
import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/ui/empty-state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Focus");
  return { title: t("title") };
}

export default function FocusPage() {
  const t = useTranslations("Focus");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <EmptyState icon={Timer} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

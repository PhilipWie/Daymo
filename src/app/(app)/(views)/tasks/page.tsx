import { ListTodo } from "lucide-react";
import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/ui/empty-state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default function TasksPage() {
  const t = useTranslations("Tasks");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <EmptyState icon={ListTodo} title={t("emptyTitle")} description={t("emptyDescription")} />
    </>
  );
}

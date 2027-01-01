import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { HistoryList } from "@/features/history/history-list";
import { readHistorySnapshot } from "@/features/history/snapshot";
import { parsePages } from "@/features/history/types";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("History");
  return { title: t("title") };
}

export default async function HistoryPage({ searchParams }: PageProps<"/history">) {
  const session = await requireSession();
  const t = await getTranslations("History");
  const settings = await getTranslations("Settings");
  const snapshot = await readHistorySnapshot(session, parsePages((await searchParams).pages));

  return (
    <>
      <PageHeader
        back={{ href: "/settings", text: settings("back") }}
        subtitle={t("intro")}
        actions={<HeaderQuickAdd />}
      >
        {t("title")}
      </PageHeader>
      <HistoryList snapshot={snapshot} />
    </>
  );
}

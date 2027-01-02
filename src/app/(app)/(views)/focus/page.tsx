import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { FocusView } from "@/features/focus/focus-view";
import { readFocusSnapshot, readFocusStats } from "@/features/focus/snapshot";
import { focusStatsSchema } from "@/lib/focus-input";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Focus");
  return { title: t("title") };
}

export default async function FocusPage({ searchParams }: PageProps<"/focus">) {
  const session = await requireSession();
  const t = await getTranslations("Focus");
  const asked = focusStatsSchema.shape.period.safeParse((await searchParams).period);
  const [snapshot, stats] = await Promise.all([
    readFocusSnapshot(session, { withDay: true }),
    readFocusStats(session, asked.success ? asked.data : "this_week"),
  ]);

  return (
    <>
      <PageHeader actions={<HeaderQuickAdd />}>{t("title")}</PageHeader>
      <FocusView initial={snapshot} stats={stats} />
    </>
  );
}

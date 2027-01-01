import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { FocusView } from "@/features/focus/focus-view";
import { readFocusSnapshot } from "@/features/focus/snapshot";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Focus");
  return { title: t("title") };
}

export default async function FocusPage() {
  const session = await requireSession();
  const t = await getTranslations("Focus");
  const snapshot = await readFocusSnapshot(session, { withDay: true });

  return (
    <>
      <PageHeader actions={<HeaderQuickAdd />}>{t("title")}</PageHeader>
      <FocusView initial={snapshot} />
    </>
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/page-header";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { readTrashSnapshot } from "@/features/trash/snapshot";
import { TrashList } from "@/features/trash/trash-list";
import { parsePages } from "@/features/trash/types";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Trash");
  return { title: t("title") };
}

export default async function TrashPage({ searchParams }: PageProps<"/trash">) {
  const session = await requireSession();
  const t = await getTranslations("Trash");
  const settings = await getTranslations("Settings");
  const snapshot = await readTrashSnapshot(session, parsePages((await searchParams).pages));

  return (
    <>
      {/* Takes the focus when the last entry has left the list. */}
      <PageHeader
        data-after-entries
        tabIndex={-1}
        actions={<HeaderQuickAdd />}
        back={{ href: "/settings", text: settings("back") }}
        subtitle={t("intro")}
      >
        {t("title")}
      </PageHeader>
      <TrashList snapshot={snapshot} />
    </>
  );
}

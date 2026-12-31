import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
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
  const snapshot = await readTrashSnapshot(session, parsePages((await searchParams).pages));

  return (
    <>
      {/* Takes the focus when the last entry has left the list. */}
      <PageTitle data-after-entries tabIndex={-1}>
        {t("title")}
      </PageTitle>
      <TrashList snapshot={snapshot} />
    </>
  );
}

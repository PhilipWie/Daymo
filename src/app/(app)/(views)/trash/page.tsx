import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { buttonClass } from "@/components/ui/button-class";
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
      <Link href="/tasks" data-back className={`${buttonClass("quiet")} mb-2 -ml-4`}>
        <ArrowLeft aria-hidden="true" className="size-5" />
        {t("back")}
      </Link>
      <PageTitle>{t("title")}</PageTitle>
      <TrashList snapshot={snapshot} />
    </>
  );
}

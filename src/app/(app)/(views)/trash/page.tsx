import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { buttonClass } from "@/components/ui/button-class";
import { TrashList } from "@/features/trash/trash-list";
import { formatDateTime } from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { requireSession } from "@/server/auth/session";
import { listTrash } from "@/server/services/trash";
import { getUserTimeZone } from "@/server/services/user-settings";

const pageSize = 50;
const maxPages = 200;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Trash");
  return { title: t("title") };
}

export default async function TrashPage({ searchParams }: PageProps<"/trash">) {
  const session = await requireSession();
  const t = await getTranslations("Trash");
  const locale = (await getLocale()) as Locale;
  const timeZone = await getUserTimeZone(session);
  // Anything else than a number of pages shows the first one.
  const wanted = Number((await searchParams).pages);
  const pages = Number.isInteger(wanted) && wanted > 1 ? Math.min(wanted, maxPages) : 1;
  const result = await listTrash("ui", { limit: pages * pageSize });
  if (result.status !== "ok") throw new Error(`The trash could not be listed: ${result.status}`);
  const { entries, hasMore, total, mark } = result.value;

  return (
    <>
      <Link href="/tasks" data-back className={`${buttonClass("quiet")} mb-2 -ml-4`}>
        <ArrowLeft aria-hidden="true" className="size-5" />
        {t("back")}
      </Link>
      <PageTitle>{t("title")}</PageTitle>
      <TrashList
        entries={entries.map((entry) => ({
          ...entry,
          deletedAt: entry.deletedAt.toISOString(),
          deletedLabel: formatDateTime(entry.deletedAt, { locale, timeZone }),
        }))}
        total={total}
        mark={mark}
        more={hasMore && pages < maxPages ? `/trash?pages=${pages + 1}` : null}
      />
    </>
  );
}

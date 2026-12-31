import { Trash2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { buttonClass } from "@/components/ui/button-class";
import { TaskList } from "@/features/tasks/task-list";
import { readSnapshot } from "@/features/tasks/snapshot";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default async function TasksPage() {
  const session = await requireSession();
  const t = await getTranslations("Tasks");
  const trash = await getTranslations("Trash");
  const lists = await readSnapshot();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>{t("title")}</PageTitle>
        <Link href="/trash" className={buttonClass("quiet")}>
          <Trash2 aria-hidden="true" className="size-5" />
          {trash("title")}
        </Link>
      </div>
      <TaskList
        lists={lists}
        timeZone={await getUserTimeZone(session)}
        now={new Date().getTime()}
      />
    </>
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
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
  const lists = await readSnapshot();

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <TaskList
        lists={lists}
        timeZone={await getUserTimeZone(session)}
        now={new Date().getTime()}
      />
    </>
  );
}

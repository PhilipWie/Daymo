import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageTitle } from "@/components/page-title";
import { TaskList } from "@/features/tasks/task-list";
import { toTaskView } from "@/features/tasks/types";
import { requireSession } from "@/server/auth/session";
import { listTasksByStatus } from "@/server/services/tasks";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default async function TasksPage() {
  const session = await requireSession();
  const t = await getTranslations("Tasks");
  // The Inbox. Projects follow with their own issue.
  const result = await listTasksByStatus("ui", { projectId: null });
  if (result.status !== "ok") throw new Error(`Tasks could not be listed: ${result.status}`);
  const { open, completed, completedTotal } = result.value;

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <TaskList
        lists={{
          open: open.map(toTaskView),
          completed: completed.map(toTaskView),
          completedTotal,
        }}
        timeZone={await getUserTimeZone(session)}
        now={new Date().getTime()}
      />
    </>
  );
}

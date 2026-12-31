import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AllTasksView } from "@/features/tasks/all-tasks";
import { readSnapshot } from "@/features/tasks/snapshot";
import { all } from "@/features/tasks/types";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default async function TasksPage() {
  const session = await requireSession();
  return (
    <AllTasksView
      snapshot={await readSnapshot(session, [all])}
      timeZone={await getUserTimeZone(session)}
      now={new Date().getTime()}
    />
  );
}

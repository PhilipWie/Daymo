import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { InboxPage } from "@/features/tasks/inbox-page";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default async function TasksPage() {
  const session = await requireSession();
  return <InboxPage session={session} />;
}

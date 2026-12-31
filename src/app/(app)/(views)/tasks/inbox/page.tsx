import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { readSnapshot } from "@/features/tasks/snapshot";
import { inbox } from "@/features/tasks/types";
import { InboxView } from "@/features/tasks/views";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tasks");
  return { title: t("title") };
}

export default async function InboxPage() {
  const session = await requireSession();
  return (
    <InboxView
      snapshot={await readSnapshot(session, [inbox])}
      timeZone={await getUserTimeZone(session)}
      now={new Date().getTime()}
    />
  );
}

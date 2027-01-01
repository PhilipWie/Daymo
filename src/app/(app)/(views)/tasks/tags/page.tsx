import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { readSnapshot } from "@/features/tasks/snapshot";
import { TagsPage } from "@/features/tasks/views";
import { requireSession } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Projects");
  return { title: t("tags") };
}

export default async function Page() {
  const session = await requireSession();
  return <TagsPage snapshot={await readSnapshot(session, [])} />;
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { SearchView } from "@/features/search/search-view";
import { readSnapshot } from "@/features/tasks/snapshot";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Search");
  return { title: t("title") };
}

// The results are loaded in the browser, which can give up on a request that gets
// no answer. The search of the address is read there.
export default async function SearchPage() {
  const session = await requireSession();

  return (
    <SearchView
      snapshot={await readSnapshot(session, [])}
      timeZone={await getUserTimeZone(session)}
      now={new Date().getTime()}
    />
  );
}

import type { Metadata, Viewport } from "next";
import { getTranslations } from "next-intl/server";

import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { readFocusSnapshot } from "@/features/focus/snapshot";
import { readSnapshot } from "@/features/tasks/snapshot";
import { todayList } from "@/features/tasks/types";
import { TodayView } from "@/features/today/today-view";
import { today } from "@/lib/due-date";
import { themeColorEntries } from "@/lib/theme";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";
import { getUserColorSet, getUserTheme } from "@/theme/theme";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Today");
  return { title: t("title") };
}

// Without a coloured header on phones, so the browser keeps the page background.
export async function generateViewport(): Promise<Viewport> {
  await requireSession();
  const [theme, color] = [await getUserTheme(), await getUserColorSet()];
  return { themeColor: themeColorEntries(theme, color, { plain: true }) };
}

export default async function TodayPage() {
  const session = await requireSession();
  const now = new Date();
  // `today` falls back to the default zone for a name that it does not know.
  const day = today(now, await getUserTimeZone(session));

  return (
    <TodayView
      tasks={await readSnapshot(session, [todayList])}
      calendar={await readCalendarSnapshot(session, { from: day, to: day })}
      focus={await readFocusSnapshot(session, { withDay: true })}
      now={now.getTime()}
    />
  );
}

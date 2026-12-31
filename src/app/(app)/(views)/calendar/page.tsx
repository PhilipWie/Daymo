import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { loadRange, parseAddress } from "@/features/calendar/address";
import { CalendarView } from "@/features/calendar/calendar-view";
import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { today } from "@/lib/due-date";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Calendar");
  return { title: t("title") };
}

export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  const session = await requireSession();
  const now = new Date();
  const params = await searchParams;
  // `today` falls back to the default zone for a name that it does not know.
  const current = today(now, await getUserTimeZone(session));
  const address = parseAddress(params, current);

  return (
    <CalendarView
      snapshot={await readCalendarSnapshot(loadRange(address))}
      address={address}
      followsToday={params.date === undefined}
      now={now.getTime()}
    />
  );
}

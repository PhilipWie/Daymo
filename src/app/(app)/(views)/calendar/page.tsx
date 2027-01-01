import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { loadRange, parseAddress } from "@/features/calendar/address";
import { CalendarView } from "@/features/calendar/calendar-view";
import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { ZoomProvider } from "@/features/calendar/use-zoom";
import { parseZoom, zoomCookieName } from "@/features/calendar/zoom";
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

  const zoom = parseZoom((await cookies()).get(zoomCookieName)?.value);

  return (
    <ZoomProvider initial={zoom}>
      <CalendarView
        snapshot={await readCalendarSnapshot(session, loadRange(address))}
        address={address}
        followsToday={params.date === undefined}
        now={now.getTime()}
      />
    </ZoomProvider>
  );
}

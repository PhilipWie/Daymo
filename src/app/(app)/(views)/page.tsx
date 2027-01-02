import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { ZoomProvider } from "@/features/calendar/use-zoom";
import { parseZoom, zoomCookieName } from "@/features/calendar/zoom";
import { readFocusSnapshot } from "@/features/focus/snapshot";
import { readSnapshot } from "@/features/tasks/snapshot";
import { todayList } from "@/features/tasks/types";
import { TodayView } from "@/features/today/today-view";
import { today } from "@/lib/due-date";
import { requireSession } from "@/server/auth/session";
import type { Session } from "@/server/services/auth";
import { readAssistantSettings } from "@/server/services/assistant-settings";
import { getUserTimeZone } from "@/server/services/user-settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Today");
  return { title: t("title") };
}

/** Only with a key that can be read and a model is there a chat. */
async function hasChat(session: Session) {
  const { readable, model } = await readAssistantSettings(session);
  return readable && !!model;
}

export async function generateViewport(): Promise<Viewport> {
  const session = await requireSession();
  // The keyboard of a phone shrinks the page, so that the input stays above it.
  return (await hasChat(session)) ? { interactiveWidget: "resizes-content" } : {};
}

export default async function TodayPage() {
  const session = await requireSession();
  const now = new Date();
  // `today` falls back to the default zone for a name that it does not know.
  const day = today(now, await getUserTimeZone(session));

  const zoom = parseZoom((await cookies()).get(zoomCookieName)?.value);

  return (
    <ZoomProvider initial={zoom}>
      <TodayView
        tasks={await readSnapshot(session, [todayList])}
        calendar={await readCalendarSnapshot(session, { from: day, to: day })}
        focus={await readFocusSnapshot(session, { withDay: true })}
        now={now.getTime()}
        chat={await hasChat(session)}
      />
    </ZoomProvider>
  );
}

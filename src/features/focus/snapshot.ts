// The focus state for the pages. Server only.
import { today } from "@/lib/due-date";
import type { FocusPeriod, FocusStatsView } from "@/lib/focus-stats";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import * as focus from "@/server/services/focus";
import { getUserTimeZone } from "@/server/services/user-settings";

import type { FocusSnapshot } from "./state";

export async function readFocusSnapshot(
  session: Session,
  { withDay = false } = {},
): Promise<FocusSnapshot> {
  const by = authorOf(session);
  const timeZone = await getUserTimeZone(session);
  const state = await focus.getFocus(by);
  if (state.status !== "ok") throw new Error("Focus could not be read");
  const day = withDay
    ? await focus.listFocus(by, { date: today(state.value.now, timeZone) })
    : undefined;
  if (day && day.status !== "ok") throw new Error("Focus could not be read");
  // As JSON writes it, with instants as text, like the answers of the route.
  return JSON.parse(
    JSON.stringify({ state: state.value, day: day?.value, timeZone }),
  ) as FocusSnapshot;
}

export async function readFocusStats(
  session: Session,
  period: FocusPeriod,
): Promise<FocusStatsView> {
  const stats = await focus.focusStats(authorOf(session), { period });
  if (stats.status !== "ok") throw new Error("Focus could not be read");
  return JSON.parse(JSON.stringify(stats.value)) as FocusStatsView;
}

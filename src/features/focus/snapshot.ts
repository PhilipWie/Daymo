// The focus state for the pages. Server only.
import { today } from "@/lib/due-date";
import type { Session } from "@/server/services/auth";
import * as focus from "@/server/services/focus";
import { getUserTimeZone } from "@/server/services/user-settings";

import type { FocusSnapshot } from "./state";

export async function readFocusSnapshot(
  session: Session,
  { withDay = false } = {},
): Promise<FocusSnapshot> {
  const timeZone = await getUserTimeZone(session);
  const state = await focus.getFocus("ui");
  if (state.status !== "ok") throw new Error("Focus could not be read");
  const day = withDay
    ? await focus.listFocus("ui", { date: today(state.value.now, timeZone) })
    : undefined;
  if (day && day.status !== "ok") throw new Error("Focus could not be read");
  // As JSON writes it, with instants as text, like the answers of the route.
  return JSON.parse(
    JSON.stringify({ state: state.value, day: day?.value, timeZone }),
  ) as FocusSnapshot;
}

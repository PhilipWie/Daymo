// The numbers of a period as the server would answer them, for component tests.
import type { ListedSessionView } from "@/lib/focus";
import { sumFocus, type FocusPeriod, type FocusStatsView } from "@/lib/focus-stats";

export function statsOf(
  list: ListedSessionView[],
  now: number,
  period: FocusPeriod = "this_week",
): FocusStatsView {
  const counted = list.map((each) => ({
    ...each,
    projectId: each.projectColor && "project",
    projectName: each.projectColor && "Demo",
  }));
  return { ...sumFocus(counted, period, new Date(now), "UTC"), list };
}

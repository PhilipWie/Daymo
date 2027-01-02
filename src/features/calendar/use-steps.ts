// Steps by keys and swipes. The address is there at once, but the page renders
// it later, so a second step goes on from what was asked for last.
import { useEffect, useRef } from "react";

import { navigate } from "@/lib/navigate";

import { calendarAddress, stepDate, type CalendarAddress } from "./address";
import type { CalendarView } from "./types";

export function useSteps({ view, date }: CalendarAddress) {
  const latest = useRef<CalendarAddress>({ view, date });
  useEffect(() => {
    latest.current = { view, date };
  }, [view, date]);

  return {
    /** Where the next step starts. */
    from: () => latest.current,
    /** With `followsToday`, the date is left out of the address. */
    go(to: CalendarAddress, followsToday = false) {
      latest.current = to;
      navigate(calendarAddress(followsToday ? { view: to.view } : to));
    },
  };
}

export type Steps = ReturnType<typeof useSteps>;

/** For a swipe: one step of `by` on or back, in the view of the address. */
export function stepBy(by: CalendarView, direction: -1 | 1, { from, go }: Steps) {
  const { view, date } = from();
  const to = { view, date: stepDate(by, date, direction) };
  // At the first or last day that there is.
  if (to.date !== date) go(to);
}

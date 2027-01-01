// Reads the days before and after the shown ones, once those are there.
import { useEffect } from "react";

import { aheadRanges, loadRange } from "./address";
import { useCalendarContext } from "./calendar-provider";
import type { CalendarView } from "./types";

/** Who steps on within this is not waited for. */
const PAUSE = 300;

export function useReadAhead(view: CalendarView | null, date: string) {
  const { readAhead } = useCalendarContext();

  useEffect(() => {
    const timer = setTimeout(
      () => readAhead(aheadRanges({ view, date }), loadRange({ view, date })),
      PAUSE,
    );
    return () => {
      clearTimeout(timer);
      // What is still waiting is not wanted anymore.
      readAhead([]);
    };
  }, [view, date, readAhead]);
}

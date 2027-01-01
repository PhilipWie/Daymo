// Reads the days before and after the shown ones, once those are there.
import { useEffect, useEffectEvent } from "react";

import { aheadRanges, loadRange } from "./address";
import { useCalendarContext } from "./calendar-provider";
import type { CalendarView } from "./types";

/** Who steps on within this is not waited for. */
const PAUSE = 300;
/** Looks whether the shown days are there, for longer than a request may take. */
const TRIES = 40;

export function useReadAhead(view: CalendarView | null, date: string) {
  const { fresh, readAhead } = useCalendarContext();

  const start = useEffectEvent(() => {
    if (!fresh(loadRange({ view, date }))) return false;
    void readAhead(aheadRanges({ view, date }));
    return true;
  });
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      timer = setTimeout(() => {
        if (!start() && ++tries < TRIES) wait();
      }, PAUSE);
    };
    wait();
    return () => {
      clearTimeout(timer);
      // What is still waiting is not wanted anymore.
      void readAhead([]);
    };
  }, [view, date, readAhead]);
}

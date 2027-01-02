// The address that was asked for last. A step goes on from it, as the page has
// the new address only when the navigation is done.
import { useEffect, useState } from "react";

import { calendarAddress, stepDate, type CalendarAddress } from "./address";
import type { CalendarView } from "./types";

/** A navigation that takes longer than this is taken as lost. */
const GIVE_UP_AFTER = 10_000;

type Asked = {
  to: CalendarAddress;
  /** The address of the page when this was last looked at. */
  seen: string;
  /** All that were asked for since then, as some of them may still arrive. */
  trail: string[];
};

export function useSteps(address: CalendarAddress) {
  const here = calendarAddress(address);
  const [asked, setAsked] = useState<Asked>();

  // Adjusted while rendering, when another address has arrived.
  if (asked && asked.seen !== here) {
    // Done, or gone elsewhere by another way.
    const over = calendarAddress(asked.to) === here || !asked.trail.includes(here);
    setAsked(over ? undefined : { ...asked, seen: here });
  }

  useEffect(() => {
    if (!asked) return;
    const forget = () => setAsked(undefined);
    window.addEventListener("popstate", forget);
    const timer = setTimeout(forget, GIVE_UP_AFTER);
    return () => {
      window.removeEventListener("popstate", forget);
      clearTimeout(timer);
    };
  }, [asked]);

  return {
    /** Where the next step starts. */
    from: asked?.to ?? address,
    pending: asked !== undefined && calendarAddress(asked.to) !== here,
    go(to: CalendarAddress) {
      setAsked((current) => ({
        to,
        seen: here,
        trail: [...(current?.trail ?? []), calendarAddress(to)],
      }));
    },
  };
}

export type Steps = ReturnType<typeof useSteps>;

/** For a swipe: one step of `by` on or back, in the view of the address. */
export function stepBy(
  by: CalendarView,
  direction: -1 | 1,
  { from, go }: Steps,
  router: { push: (address: string) => void },
) {
  const to = { view: from.view, date: stepDate(by, from.date, direction) };
  // At the first or last day that there is.
  if (to.date === from.date) return;
  go(to);
  router.push(calendarAddress(to));
}

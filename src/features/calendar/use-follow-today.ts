// Without a date in the address, the days shown have to be those around today.
// The page can be older than that: after midnight, or when back brings it again
// as it was rendered before.
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef } from "react";

import type { PlainDate } from "@/lib/format";

/** Between the requests for a day that the server has not reached yet. */
const PAUSES = [5_000, 15_000, 60_000];

export function useFollowToday(
  /** The address has no date. */
  followsToday: boolean,
  /** The day that the page was rendered for. */
  rendered: PlainDate,
  /** The day that it is now, in the zone of the user. */
  current: PlainDate,
  /**
   * Asks again for as long as the page is of another day, as with a clock that is
   * ahead of the server's, and calls this each time. Without it, once a day.
   */
  askAgain?: () => void,
) {
  const router = useRouter();
  // Once a day, so that a wrong clock in the browser causes no loop.
  const askedOn = useRef<PlainDate>(undefined);
  useEffect(() => {
    if (!followsToday || rendered === current || askedOn.current === current) return;
    askedOn.current = current;
    router.refresh();
  }, [followsToday, rendered, current, router]);

  const behind = followsToday && rendered !== current && askAgain !== undefined;
  const ask = useEffectEvent(() => {
    // Nobody sees a hidden page, and offline there is no answer.
    if (document.visibilityState !== "visible" || !navigator.onLine) return false;
    router.refresh();
    askAgain?.();
    return true;
  });
  useEffect(() => {
    if (!behind) return;
    let timer: ReturnType<typeof setTimeout>;
    let asked = 0;
    const wait = () => {
      timer = setTimeout(
        () => {
          if (ask()) asked++;
          wait();
        },
        PAUSES[Math.min(asked, PAUSES.length - 1)],
      );
    };
    wait();
    return () => clearTimeout(timer);
  }, [behind, current]);
}

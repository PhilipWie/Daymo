// Without a date in the address, the days shown have to be those around today.
// The page can be older than that: after midnight, or when back brings it again
// as it was rendered before.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import type { PlainDate } from "@/lib/format";

export function useFollowToday(
  /** The address has no date. */
  followsToday: boolean,
  /** The day that the page was rendered for. */
  rendered: PlainDate,
  /** The day that it is now, in the zone of the user. */
  current: PlainDate,
) {
  const router = useRouter();
  // Once a day, so that a wrong clock in the browser causes no loop.
  const askedOn = useRef<PlainDate>(undefined);
  useEffect(() => {
    if (!followsToday || rendered === current || askedOn.current === current) return;
    askedOn.current = current;
    router.refresh();
  }, [followsToday, rendered, current, router]);
}

// The time that is left, calculated from the timestamps whenever it is looked at.
// Nothing is counted, so that sleep and slowed timers do no harm.
import { useSyncExternalStore } from "react";

import { remainingSeconds, type FocusClock } from "@/lib/focus";

/** Often enough that a second is at most this late. */
const LOOK_EVERY = 250;

function subscribe(changed: () => void) {
  const timer = setInterval(changed, LOOK_EVERY);
  document.addEventListener("visibilitychange", changed);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", changed);
  };
}

/**
 * `offset` is how far the server's clock is ahead. Without one, as on the server,
 * it is the time left at `serverNow`.
 */
export function useRemaining(
  session: FocusClock | null | undefined,
  offset: number | undefined,
  serverNow: string,
): number {
  const atServer = () => (session ? remainingSeconds(session, serverNow) : 0);
  return useSyncExternalStore(
    subscribe,
    () =>
      session && offset !== undefined
        ? remainingSeconds(session, new Date(Date.now() + offset))
        : atServer(),
    atServer,
  );
}

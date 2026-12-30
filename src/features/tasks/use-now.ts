import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
/** Often enough that "overdue" is at most this late. */
const CHECK_EVERY = 5_000;

function subscribe(changed: () => void) {
  const timer = setInterval(changed, CHECK_EVERY);
  // Timers of hidden tabs are slowed down or stopped.
  document.addEventListener("visibilitychange", changed);
  window.addEventListener("focus", changed);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", changed);
    window.removeEventListener("focus", changed);
  };
}

// The same value for a minute, so that the list renders only then.
const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE;

/** The current time, also in a tab that stays open. The server's until it is in the browser. */
export function useNow(serverNow: number): Date {
  return new Date(useSyncExternalStore(subscribe, minute, () => serverNow));
}

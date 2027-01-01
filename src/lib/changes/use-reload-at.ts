// Reads again once a point in time has passed that changes what is shown.
import { useEffect, useEffectEvent } from "react";

/** The clock of the server may be behind, so it asks again a few times. */
const PAUSES = [2_000, 5_000, 15_000, 30_000, 60_000];
/** A longer timer would fire at once. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * Calls `reload` at `at`, an ISO 8601 time, and again after each pause for as
 * long as `at` stays the same, so at most six times.
 */
export function useReloadAt(at: string | undefined, reload: () => unknown) {
  const run = useEffectEvent(reload);
  useEffect(() => {
    if (!at) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      // Nothing is read for a hidden window, but at once when it is back.
      if (document.visibilityState === "hidden") {
        document.addEventListener("visibilitychange", wait, { once: true });
        return;
      }
      const left = Date.parse(at) - Date.now();
      if (left > 0) {
        timer = setTimeout(wait, Math.min(left, MAX_DELAY));
        return;
      }
      void run();
      if (tries < PAUSES.length) timer = setTimeout(wait, PAUSES[tries++]);
    };
    // Not in the effect itself, which runs while the page is still arriving.
    timer = setTimeout(wait, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wait);
    };
  }, [at]);
}

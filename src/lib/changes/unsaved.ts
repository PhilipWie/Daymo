// What would be lost if the page were left now. Whoever holds such work says so
// here: the browser then warns, and the logout asks. The logout does not rely on
// the warning, which not every browser shows, such as Safari on the iPhone.
import { useEffect } from "react";

let holders = 0;
let discarding = false;

export function useUnsaved(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!discarding) event.preventDefault();
    };
    holders += 1;
    window.addEventListener("beforeunload", warn);
    return () => {
      holders -= 1;
      window.removeEventListener("beforeunload", warn);
    };
  }, [active]);
}

export const hasUnsaved = (): boolean => holders > 0;

/**
 * For when the user has chosen to lose it: the browser does not ask a second
 * time. Returns how to take that back, for a page that stays after all.
 */
export function discardUnsaved(): () => void {
  discarding = true;
  return () => {
    discarding = false;
  };
}

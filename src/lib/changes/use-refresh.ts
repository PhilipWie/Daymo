// Reads what is on screen again every minute, for as long as the window is
// visible, and on coming back to it. After an answer that the session has ended,
// only coming back asks once, as the user may have signed in elsewhere.
import { useEffect, useEffectEvent } from "react";

import { sessionOver, sessionResumed } from "@/lib/request";

import { isDragging } from "./dragging";

export const REFRESH_EVERY = 60_000;
/** At least this long after it appeared, also if what is shown is already old. */
const MIN_PAUSE = 10_000;
/** Focus and visibility come together, one read is enough for both. */
const SAME_MOMENT = 500;
/** While something is dragged, which new entries would disturb. */
const DRAG_PAUSE = 1_000;

/** When a return to the window last let reading start again. */
let resumed = -Infinity;

const visible = () => document.visibilityState === "visible";

type Options = {
  /** Starts anew when what is shown changes. */
  of?: string;
  /** When it was read last, if that is known. Else the last attempt counts. */
  readAt?: () => number | undefined;
  /** Reads on every return to the window, not only after a minute. */
  onReturn?: boolean;
};

/** `read` is not called again before the promise that it returns is settled. */
export function useRefresh(read: () => unknown, { of, readAt, onReturn }: Options = {}) {
  const run = useEffectEvent(read);
  const lastRead = useEffectEvent(() => readAt?.());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const began = Date.now();
    // The last attempt of this hook, which may have failed.
    let tried: number | undefined;
    let returned = 0;
    let running = false;
    let over = false;

    const since = () => lastRead() ?? tried ?? began;
    const due = () =>
      Math.max(
        since() + REFRESH_EVERY,
        tried === undefined ? began + MIN_PAUSE : tried + REFRESH_EVERY,
      );

    async function attempt() {
      if (running || over || !visible()) return;
      if (isDragging()) {
        clearTimeout(timer);
        timer = setTimeout(() => void attempt(), DRAG_PAUSE);
        return;
      }
      running = true;
      tried = Date.now();
      try {
        await run();
      } finally {
        running = false;
        wait();
      }
    }
    function wait() {
      clearTimeout(timer);
      if (running || over || !visible()) return;
      timer = setTimeout(() => {
        // Looks again later, as signing in does not start anything here.
        if (sessionOver()) timer = setTimeout(wait, REFRESH_EVERY);
        // It may have been read in between.
        else if (Date.now() >= due()) void attempt();
        else wait();
      }, Math.max(due() - Date.now(), 0));
    }
    function back() {
      if (!visible()) return clearTimeout(timer);
      const now = Date.now();
      const old = now >= since() + REFRESH_EVERY;
      // After a session that had ended, one attempt asks. Reading goes on if
      // that gets no answer, and stops again if it says so once more. All that
      // hear of this return ask.
      if (sessionOver()) {
        resumed = now;
        sessionResumed();
      }
      const ended = now >= resumed && now - resumed < SAME_MOMENT;
      const wanted = onReturn || ended ? now - returned > SAME_MOMENT : old;
      returned = now;
      if (wanted) void attempt();
      else wait();
    }

    wait();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      over = true;
      clearTimeout(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [of, onReturn]);
}

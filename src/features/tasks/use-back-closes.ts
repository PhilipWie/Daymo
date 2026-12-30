import { useEffect, useEffectEvent, useRef, useState } from "react";

const marker = "daymoDialog";

/**
 * While `open`, the back button and the back gesture call `back` instead of
 * leaving the page. For that, an entry is added to the history, which Next.js
 * supports for `history.pushState`: it has the same address, so going back to
 * the one before changes nothing else.
 */
export function useBackCloses(open: boolean, back: () => void) {
  const entry = useRef<"none" | "added" | "removing">("none");
  // Checks again after the history changed.
  const [check, setCheck] = useState(0);
  const goBack = useEffectEvent(back);

  useEffect(() => {
    if (open && entry.current === "none") {
      entry.current = "added";
      window.history.pushState({ ...window.history.state, [marker]: true }, "");
    } else if (!open && entry.current === "added") {
      // Unless something else has moved on in the history meanwhile.
      if (window.history.state?.[marker]) {
        entry.current = "removing";
        window.history.back();
      } else {
        entry.current = "none";
      }
    }
  }, [open, check]);

  useEffect(() => {
    function popped() {
      if (entry.current === "none") return;
      const removed = entry.current === "removing";
      entry.current = "none";
      if (!removed) goBack();
      setCheck((value) => value + 1);
    }
    window.addEventListener("popstate", popped);
    return () => window.removeEventListener("popstate", popped);
  }, []);
}

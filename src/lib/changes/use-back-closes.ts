import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";

const marker = "daymoDialog";

/**
 * While `open`, the back button and the back gesture call `back` instead of
 * leaving the page. For that, an entry is added to the history, which Next.js
 * supports for `history.pushState`: it has the same address, so going back to
 * the one before changes nothing else.
 *
 * While a link is leading elsewhere, the history is left alone: going back would
 * cancel the navigation, and an entry added now would end up below the new page.
 * A dialog that is open when the page arrives gets its entry then.
 */
export function useBackCloses(open: boolean, back: () => void) {
  const entry = useRef<"none" | "added" | "removing">("none");
  // Checks again after the history changed.
  const [check, setCheck] = useState(0);
  const goBack = useEffectEvent(back);
  const pathname = usePathname();
  // The page that a clicked link leads to, until it has arrived.
  const target = useRef<string>(null);

  useEffect(() => {
    function clicked(event: MouseEvent) {
      const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
      if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
      const link = (event.target as Element).closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.download) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin) return;
      target.current = url.pathname === location.pathname ? null : url.pathname;
    }
    // Before the link handles the click itself.
    document.addEventListener("click", clicked, true);
    return () => document.removeEventListener("click", clicked, true);
  }, []);

  useEffect(() => {
    target.current = null;
  }, [pathname]);

  useEffect(() => {
    if (target.current) return;
    // A navigation has left the entry behind.
    if (entry.current === "added" && !window.history.state?.[marker]) entry.current = "none";
    if (open && entry.current === "none") {
      entry.current = "added";
      window.history.pushState({ ...window.history.state, [marker]: true }, "");
    } else if (!open && entry.current === "added") {
      entry.current = "removing";
      window.history.back();
    }
  }, [open, check, pathname]);

  useEffect(() => {
    function popped() {
      target.current = null;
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

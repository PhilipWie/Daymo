import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";

const marker = "daymoDialog";
/** The marker of the entry that was added last. */
const top = "daymoDialogTop";

// The history is one for all dialogs, and going back takes effect later. While an
// entry is being removed, no other one may be added: it would be taken for it.
type Listener = (state: Record<string, unknown> | null | undefined) => void;
const listeners = new Set<Listener>();
let removing: ReturnType<typeof setTimeout> | undefined;
let listening = false;
/** A navigation can swallow a step back, which then never arrives. */
const GIVE_UP_AFTER = 2_000;

/** One after the other in one go, so that no dialog adds an entry in between. */
function settle(state: Parameters<Listener>[0]) {
  clearTimeout(removing);
  removing = undefined;
  for (const listener of [...listeners]) listener(state);
}

function removeEntry() {
  removing = setTimeout(() => settle(undefined), GIVE_UP_AFTER);
  window.history.back();
}

/** Stays for good, also while there is no dialog: a step back may be on its way. */
function listen(listener: Listener) {
  if (!listening) window.addEventListener("popstate", (event) => settle(event.state));
  listening = true;
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What each dialog does when a click on a link is cancelled after all. */
const cancelled = new Set<(event: Event) => void>();

/**
 * Cancels a click on a link, instead of `preventDefault`: the page stays. The
 * link of Next.js prevents the default too when it leads on, so that alone does
 * not tell the two apart.
 */
export function stayOnPage(event: { nativeEvent: Event; preventDefault: () => void }) {
  event.preventDefault();
  for (const forget of cancelled) forget(event.nativeEvent);
}

/**
 * While `open`, the back button and the back gesture call `back` instead of
 * leaving the page. For that, an entry is added to the history, which Next.js
 * supports for `history.pushState`: it has the same address, so going back to
 * the one before changes nothing else.
 *
 * While a link is leading elsewhere, the history is left alone: going back would
 * cancel the navigation, and an entry added now would end up below the new page.
 * A dialog that is open when the page arrives gets its entry then.
 *
 * Each dialog has its own entry, so that one press of back closes only the one on
 * top. An entry carries the markers of those below it. Every entry gets a new
 * random marker: the history keeps the old ones, also across a reload.
 *
 * A dialog that opens while another one removes its entry gets its own after that.
 */
export function useBackCloses(open: boolean, back: () => void) {
  // The marker of the entry that was added last by this dialog.
  const own = useRef("");
  const entry = useRef<"none" | "added" | "removing">("none");
  // Checks again after the history changed.
  const [check, setCheck] = useState(0);
  const goBack = useEffectEvent(back);
  const pathname = usePathname();
  // The page that a clicked link leads to, until it has arrived.
  const target = useRef<string>(null);

  useEffect(() => {
    /** The last click that changed the target, and the one before it. */
    let noted: { event: Event; before: string | null } | undefined;
    function forget(event: Event) {
      if (noted?.event === event) target.current = noted.before;
    }
    function clicked(event: MouseEvent) {
      const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
      if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
      const link = (event.target as Element).closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.download) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin) return;
      noted = { event, before: target.current };
      target.current = url.pathname === location.pathname ? null : url.pathname;
    }
    // Before the link handles the click itself.
    document.addEventListener("click", clicked, true);
    cancelled.add(forget);
    return () => {
      document.removeEventListener("click", clicked, true);
      cancelled.delete(forget);
    };
  }, []);

  useEffect(() => {
    target.current = null;
  }, [pathname]);

  useEffect(() => {
    if (target.current) return;
    // A navigation has left the entry behind.
    if (entry.current === "added" && !window.history.state?.[own.current]) entry.current = "none";
    // Checked again once the other entry is gone.
    if (removing !== undefined) return;
    if (open && entry.current === "none") {
      entry.current = "added";
      const id = `${marker}:${crypto.randomUUID()}`;
      own.current = id;
      window.history.pushState({ ...window.history.state, [id]: true, [top]: id }, "");
    } else if (!open && entry.current === "added" && window.history.state?.[top] === own.current) {
      // Below another one, it waits until that is gone.
      entry.current = "removing";
      removeEntry();
    }
  }, [open, check, pathname]);

  useEffect(
    () =>
      // `undefined` if the step back did not arrive.
      listen((state) => {
        const again = () => setCheck((value) => value + 1);
        if (state === undefined) {
          if (entry.current === "removing") entry.current = "none";
          return again();
        }
        target.current = null;
        // It may have waited for this.
        if (entry.current === "none") return again();
        // Only an entry above this one is gone.
        if (state?.[own.current]) return again();
        const removed = entry.current === "removing";
        entry.current = "none";
        if (!removed) goBack();
        again();
      }),
    [],
  );
}

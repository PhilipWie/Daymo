import { useEffect, useEffectEvent } from "react";

type Disclosure = {
  open: boolean;
  /** Of the panel. */
  id: string;
  /** Of the button that opens it. */
  buttonId: string;
  onClose: () => void;
};

/**
 * Closes a panel of links and buttons on Escape and when the focus goes on. The
 * result closes it and gives the focus back to the button, for a press outside
 * or on an entry.
 */
export function useDisclosure({ open, id, buttonId, onClose }: Disclosure) {
  /** Also so that a dialog that follows gives the focus back to the button. */
  function close() {
    document.getElementById(buttonId)?.focus({ preventScroll: true });
    onClose();
  }

  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    close();
  });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open]);

  // Without a target, as for a press in Safari, the press itself decides.
  const leaves = useEffectEvent((next: EventTarget) => {
    const panel = document.getElementById(id);
    if (next instanceof Element && next.id !== buttonId && !panel?.contains(next)) onClose();
  });
  useEffect(() => {
    if (!open) return;
    const moved = (event: FocusEvent) => leaves(event.target!);
    document.addEventListener("focusin", moved);
    return () => document.removeEventListener("focusin", moved);
  }, [open]);

  return close;
}

"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef, type ReactNode, type RefObject } from "react";

import { Button } from "./button";
import { DOUBLE_CLICK } from "./double-click";
import { addOpenDialog } from "./open-dialogs";

type DialogProps = {
  open: boolean;
  /** Called when the dialog wants to close, also on Escape. Set `open` to false then. */
  onClose: () => void;
  /**
   * Called by the close button instead of `onClose`, to close without a question.
   * Right after the dialog opened, the button calls `onClose` all the same.
   */
  onDismiss?: () => void;
  title: ReactNode;
  children: ReactNode;
  /** What gets the focus on opening. Without it, the close button does. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Places to try on closing, before the one that it was opened from. */
  returnFocus?: (opener: Element | null) => (Element | null)[];
  /**
   * "sheet" is in the colours of the navigation and rises from the bottom, from
   * `md` up it stands beside the bar. "drawer" is in those of the page.
   */
  variant?: keyof typeof variants;
};

const variants = {
  dialog:
    "m-auto w-[min(28rem,calc(100%-2rem))] rounded-panel border border-border bg-surface p-5 text-text",
  drawer:
    "mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-lg rounded-t-hero bg-surface px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-text",
  sheet:
    "mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-lg rounded-t-hero bg-nav px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-nav-text [--focus-ring:var(--accent-ring)] md:mt-[calc(1rem+env(safe-area-inset-top))] md:mr-auto md:mb-auto md:ml-[calc(6.75rem+env(safe-area-inset-left))] md:max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] md:max-w-sm md:rounded-panel",
};

/** To the first place that takes the focus, or to the content if none does. */
export function restoreFocus(places: (Element | null)[]) {
  for (const place of places) {
    if (!(place instanceof HTMLElement) || place === document.body) continue;
    place.focus();
    if (document.activeElement === place) return;
  }
  document.querySelector("main")?.focus({ preventScroll: true });
}

/** A modal dialog. The browser keeps the page behind it out of reach. */
export function Dialog({
  open,
  onClose,
  onDismiss,
  title,
  children,
  initialFocus,
  returnFocus,
  variant = "dialog",
}: DialogProps) {
  const t = useTranslations("Common");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const wanted = useRef(false);
  const openedAt = useRef(0);
  const focusInitial = useEffectEvent(() => initialFocus?.current?.focus());
  const placesFor = useEffectEvent((opener: Element | null) => returnFocus?.(opener) ?? []);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;

    const opener = document.activeElement;
    wanted.current = true;
    openedAt.current = Date.now();
    dialog.showModal();
    focusInitial();
    const remove = addOpenDialog(dialog);

    return () => {
      wanted.current = false;
      remove();
      dialog.close();
      restoreFocus([...placesFor(opener), opener]);
    };
  }, [open]);

  // The second press of a double one is meant for the dialog that was there before,
  // when the next one that waited has taken its place.
  function dismiss() {
    if (onDismiss && Date.now() - openedAt.current > DOUBLE_CLICK) onDismiss();
    else onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape. Handled as a key, because browsers let a second `cancel` in a row
      // close the dialog, whatever the page answers.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) {
          return;
        }
        event.preventDefault();
        onClose();
      }}
      // Other requests to close, such as the back button of Android. Closing is left to
      // `open`, so that the state never lags behind the dialog.
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      // For when the browser closes it anyway. The event arrives late, so the dialog may
      // be open again.
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (!open || dialog.open) return;
        onClose();
        // The owner may keep it open, for example to ask about unsaved input.
        setTimeout(() => {
          if (wanted.current && dialog.isConnected && !dialog.open) dialog.showModal();
        });
      }}
      className={`${variants[variant]} shadow-raised backdrop:bg-backdrop`}
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 id={titleId} className="min-w-0 font-display text-xl font-semibold break-words">
          {title}
        </h2>
        <Button
          variant="icon"
          aria-label={t("close")}
          // A field that loses the focus may change the form, which moves the button
          // away before the click.
          onMouseDown={onDismiss && ((event) => event.preventDefault())}
          // A held Enter presses again and again.
          onKeyDown={(event) => {
            if (event.repeat && event.key === "Enter") event.preventDefault();
          }}
          onClick={dismiss}
        >
          <X aria-hidden="true" className="size-5" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}

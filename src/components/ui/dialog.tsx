"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef, type ReactNode, type RefObject } from "react";

import { Button } from "./button";
import { addOpenDialog } from "./open-dialogs";

type DialogProps = {
  open: boolean;
  /** Called when the dialog wants to close, also on Escape. Set `open` to false then. */
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** What gets the focus on opening. Without it, the close button does. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** "sheet" rises from the bottom, in the colours of the navigation. */
  variant?: keyof typeof variants;
};

const variants = {
  dialog:
    "m-auto w-[min(28rem,calc(100%-2rem))] rounded-panel border border-border bg-surface p-5 text-text",
  sheet:
    "mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-lg rounded-t-hero bg-nav px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-nav-text [--focus-ring:var(--accent-ring)]",
};

/** Back to where the dialog was opened from, or to the content if that is gone. */
function restoreFocus(opener: Element | null) {
  if (opener instanceof HTMLElement && opener !== document.body) {
    opener.focus();
    if (document.activeElement === opener) return;
  }
  document.querySelector("main")?.focus({ preventScroll: true });
}

/** A modal dialog. The browser keeps the page behind it out of reach. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  initialFocus,
  variant = "dialog",
}: DialogProps) {
  const t = useTranslations("Common");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const wanted = useRef(false);
  const focusInitial = useEffectEvent(() => initialFocus?.current?.focus());

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;

    const opener = document.activeElement;
    wanted.current = true;
    dialog.showModal();
    focusInitial();
    const remove = addOpenDialog(dialog);

    return () => {
      wanted.current = false;
      remove();
      dialog.close();
      restoreFocus(opener);
    };
  }, [open]);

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
        <Button variant="icon" aria-label={t("close")} onClick={onClose}>
          <X aria-hidden="true" className="size-5" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}

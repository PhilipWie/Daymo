"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { Button } from "./button";

type DialogProps = {
  open: boolean;
  /** Called when the dialog wants to close, also on Escape. Set `open` to false then. */
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
};

/** A modal dialog. The browser keeps the focus inside it. */
export function Dialog({ open, onClose, title, children }: DialogProps) {
  const t = useTranslations("Common");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;

    const opener = document.activeElement;
    dialog.showModal();

    return () => {
      dialog.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // The event arrives late, so the dialog may be open again.
      onClose={(event) => {
        if (open && !event.currentTarget.open) onClose();
      }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-md border border-border bg-background p-4 text-text backdrop:bg-backdrop"
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <Button variant="quiet" aria-label={t("close")} onClick={onClose} className="px-0!">
          <X aria-hidden="true" className="size-5" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}

"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { Button } from "./button";

type Props = {
  /** What is set in it, shown beside the button while closed. */
  summary?: string;
  /** Something in it has to be seen now, such as an error. */
  force?: boolean;
  children: ReactNode;
};

/** The rest of a form, closed at first. It stays on the page while closed, with its input. */
export function More({ summary, force = false, children }: Props) {
  const t = useTranslations("Common");
  const id = useId();
  const [open, setOpen] = useState(false);
  if (force && !open) setOpen(true);
  const line = !open && summary;

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Button
          variant="quiet"
          className="shrink-0 px-2!"
          aria-expanded={open}
          aria-controls={id}
          aria-describedby={line ? `${id}-summary` : undefined}
          onClick={() => setOpen(!open)}
        >
          {t("more")}
          <ChevronDown aria-hidden="true" className={`size-4 ${open ? "rotate-180" : ""}`} />
        </Button>
        {line && (
          <span id={`${id}-summary`} className="line-clamp-2 min-w-0 text-sm break-words text-muted">
            {line}
          </span>
        )}
      </div>
      <div id={id} hidden={!open} className="flex flex-col gap-4">
        {children}
      </div>
    </>
  );
}

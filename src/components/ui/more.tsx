"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { Button } from "./button";

type Props = {
  /** There is something to see: open from the start, and once it gets so. */
  initially?: boolean;
  /** Something in it has to be seen now, such as an error. */
  force?: boolean;
  children: ReactNode;
};

/** The rest of a short form. It stays on the page while closed, with its input. */
export function More({ initially = false, force = false, children }: Props) {
  const t = useTranslations("Common");
  const id = useId();
  const [open, setOpen] = useState(initially);
  const [seen, setSeen] = useState(initially);
  if (seen !== initially) {
    setSeen(initially);
    if (initially) setOpen(true);
  }
  if (force && !open) setOpen(true);

  return (
    <>
      <Button
        variant="quiet"
        className="self-start px-2!"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {t("more")}
        <ChevronDown aria-hidden="true" className={`size-4 ${open ? "rotate-180" : ""}`} />
      </Button>
      <div id={id} hidden={!open} className="flex flex-col gap-4">
        {children}
      </div>
    </>
  );
}

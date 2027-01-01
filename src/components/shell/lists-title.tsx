"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { createContext, useContext, type ReactNode } from "react";

/** Set by the frame: opens the sheet of the phone with the lists. */
export const OpenListsContext = createContext<(() => void) | null>(null);

type ListsTitleProps = {
  /** The name of the page, on the button of the phone. */
  name: string;
  /** The title from `md` up, where it is plain text. */
  children?: ReactNode;
};

/** The title of a task page, which on phones is the way to the other lists. */
export function ListsTitle({ name, children = name }: ListsTitleProps) {
  const t = useTranslations("Shell");
  const open = useContext(OpenListsContext);

  return (
    <>
      <span className="max-md:hidden">{children}</span>
      <button
        type="button"
        data-lists-title
        aria-haspopup="dialog"
        aria-label={t("listsOf", { name })}
        onClick={(event) => {
          // Not every browser does on a tap, and the focus comes back to it.
          event.currentTarget.focus();
          open?.();
        }}
        className="-ml-1 inline-flex min-h-12 max-w-full cursor-pointer items-center gap-2 rounded-control px-1 text-left md:hidden"
      >
        <span className="min-w-0 break-words">{name}</span>
        <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
      </button>
    </>
  );
}

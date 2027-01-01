"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { createContext, useContext } from "react";

/** Set by the frame: opens the sheet with the lists. */
export const OpenListsContext = createContext<(() => void) | null>(null);

/** The title of a task page, which is the way to the other lists. */
export function ListsTitle({ name }: { name: string }) {
  const t = useTranslations("Shell");
  const open = useContext(OpenListsContext);

  return (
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
      className="-ml-1 inline-flex min-h-12 max-w-full cursor-pointer items-center gap-2 rounded-control px-1 text-left"
    >
      <span className="min-w-0 break-words">{name}</span>
      <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
    </button>
  );
}

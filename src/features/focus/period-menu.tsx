"use client";

// The title of the analysis, which opens a menu of the periods, as the month of
// the calendar does. The choice is in the address, so that reload and back work.
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useDisclosure } from "@/components/ui/use-disclosure";
import { focusPeriods, type FocusPeriod } from "@/lib/focus-stats";
import { navigate } from "@/lib/navigate";

export function PeriodMenu({ period }: { period: FocusPeriod }) {
  const t = useTranslations("Focus.period");
  const buttonId = useId();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const choose = useDisclosure({ open, id: menuId, buttonId, onClose: () => setOpen(false) });

  return (
    <div className="relative self-start">
      <h2>
        <button
          id={buttonId}
          type="button"
          data-period
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen(!open)}
          // Above what closes the menu, so that it can close it too.
          className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control font-semibold text-muted ${open ? "relative z-50" : ""}`}
        >
          {t(period)}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </button>
      </h2>
      {/* A press outside lands here, and so does nothing else. */}
      {open && <div aria-hidden="true" onClick={choose} className="fixed inset-0 z-40" />}
      <div
        id={menuId}
        hidden={!open}
        role="group"
        aria-label={t("label")}
        tabIndex={-1}
        className="absolute top-full left-0 z-50 mt-1 w-64 rounded-panel border border-border bg-surface p-1.5 shadow-raised"
      >
        <ul className="flex flex-col gap-0.5">
          {focusPeriods.map((each) => {
            const href = each === "this_week" ? "/focus" : `/focus?period=${each}`;
            return (
              <li key={each}>
                <Link
                  href={href}
                  prefetch={false}
                  aria-current={each === period ? "page" : undefined}
                  onClick={(event) => {
                    // With a modifier, it is a link as any other.
                    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                    event.preventDefault();
                    choose();
                    setOpen(false);
                    navigate(href);
                  }}
                  className="flex min-h-12 items-center gap-2 rounded-control px-4 font-medium hover:bg-surface-hover aria-[current]:bg-accent-soft aria-[current]:font-semibold aria-[current]:text-accent-soft-ink"
                >
                  <span className="flex-1">{t(each)}</span>
                  {each === period && <Check aria-hidden="true" className="size-5 shrink-0" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

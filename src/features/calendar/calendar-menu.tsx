"use client";

// The menu of the month name on a phone: the views, other dates, and what has no
// button of its own there. A disclosure with links and buttons, not an ARIA menu.
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent } from "react";

import { useTasks } from "@/features/tasks/tasks-provider";
import type { PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, type CalendarAddress } from "./address";
import type { CalendarView } from "./types";
import type { Steps } from "./use-steps";

const views = ["day", "3days", "month"] as const;

const itemClass =
  "flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-control px-4 text-left font-medium hover:bg-surface-hover";

type Props = {
  id: string;
  /** Of the button that opens it. */
  buttonId: string;
  open: boolean;
  onClose: () => void;
  view: CalendarView | null;
  steps: Steps;
  today: PlainDate;
  unplanned?: number;
  onUnplanned: () => void;
};

export function CalendarMenu(props: Props) {
  const { id, buttonId, open, onClose, view, steps, today, unplanned, onUnplanned } = props;
  const t = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const quickAdd = useTranslations("QuickAdd");
  const { openQuickAdd } = useTasks();
  const { from, go } = steps;

  const focusButton = () => document.getElementById(buttonId)?.focus({ preventScroll: true });

  /** Also so that a dialog that follows gives the focus back to the button. */
  function choose() {
    focusButton();
    onClose();
  }

  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    choose();
  });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open]);

  // Closes once the focus goes on to something else. Without a target, as for a
  // press in Safari, the press itself decides.
  const leaves = useEffectEvent((next: EventTarget) => {
    const menu = document.getElementById(id);
    if (next instanceof Element && next.id !== buttonId && !menu?.contains(next)) onClose();
  });
  useEffect(() => {
    if (!open) return;
    const moved = (event: globalThis.FocusEvent) => leaves(event.target!);
    document.addEventListener("focusin", moved);
    return () => document.removeEventListener("focusin", moved);
  }, [open]);

  /** A real link, which also remembers where it leads. */
  const to = (target: CalendarAddress) => ({
    href: calendarAddress(target),
    onNavigate: () => go(target),
    onClick: choose,
  });
  const by = from.view === "month" ? "month" : "week";
  const step = (direction: -1 | 1) =>
    to({ view: from.view, date: stepDate(by, from.date, direction) });
  // Without a view, a phone shows the day.
  const shown = view ?? "day";

  return (
    <>
      {/* A press outside lands here, and so opens and creates nothing. */}
      {open && (
        <div data-menu-backdrop aria-hidden="true" onClick={choose} className="fixed inset-0 z-40 md:hidden" />
      )}
      <div
        id={id}
        hidden={!open}
        role="group"
        aria-label={t("menu.label")}
        // A press between the entries keeps the focus in the menu.
        tabIndex={-1}
        className="absolute top-full left-0 z-50 mt-1 max-h-[calc(100dvh-10rem)] w-64 overflow-y-auto rounded-panel border border-border bg-surface p-1.5 text-base font-normal shadow-raised md:hidden"
      >
        {open && (
          <ul className="flex flex-col gap-0.5">
            {views.map((value) => (
              <li key={value}>
                <Link
                  {...to({ view: value, date: from.date })}
                  aria-current={value === shown ? "page" : undefined}
                  className={`${itemClass} aria-[current]:bg-accent-soft aria-[current]:font-semibold aria-[current]:text-accent-soft-ink`}
                >
                  <span className="flex-1">{t(`menu.${value}`)}</span>
                  {value === shown && <Check aria-hidden="true" className="size-5 shrink-0" />}
                </Link>
              </li>
            ))}
            <li className="mt-1 flex gap-1 border-t border-border pt-1.5">
              <Link {...step(-1)} aria-label={t(`previous.${by}`)} className={`${itemClass} px-3!`}>
                <ChevronLeft aria-hidden="true" className="size-5 shrink-0" />
                {t(`view.${by}`)}
              </Link>
              <Link
                {...step(1)}
                aria-label={t(`next.${by}`)}
                className={`${itemClass} justify-end px-3!`}
              >
                {t(`view.${by}`)}
                <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
              </Link>
            </li>
            <li>
              <Link
                href={calendarAddress({ view: from.view })}
                onNavigate={() => go({ view: from.view, date: today })}
                onClick={choose}
                className={itemClass}
              >
                {t("today")}
              </Link>
            </li>
            {unplanned !== undefined && (
              <li>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => {
                    choose();
                    onUnplanned();
                  }}
                  className={itemClass}
                >
                  <span className="flex-1">{planning("unplanned.title")}</span>{" "}
                  <span className="text-muted">{unplanned}</span>
                </button>
              </li>
            )}
            <li>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  choose();
                  openQuickAdd(null);
                }}
                className={itemClass}
              >
                {quickAdd("open")}
              </button>
            </li>
          </ul>
        )}
      </div>
    </>
  );
}

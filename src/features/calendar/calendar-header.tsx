"use client";

// The title with the days shown, the steps to before and after, and the switch
// between the views. All of them are links, so that back works. On phones the
// title is the month, and opens a menu with all of these.
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, viewDays, type CalendarAddress } from "./address";
import { CalendarMenu } from "./calendar-menu";
import type { CalendarView } from "./types";
import type { Steps } from "./use-steps";
import { ZoomButtons, ZoomKeys } from "./zoom-controls";

const views = ["day", "week", "month"] as const;

const linkClass =
  "flex min-h-11 min-w-11 items-center justify-center rounded-control bg-control px-4 font-semibold text-text-strong hover:brightness-95 aria-[current]:bg-selected aria-[current]:text-on-selected";

type Props = {
  address: CalendarAddress;
  steps: Steps;
  today: PlainDate;
  onNew: () => void;
  /** How many tasks are not planned. Without it, there is no such list. */
  unplanned?: number;
  onUnplanned: () => void;
};

export function CalendarHeader({ address, steps, today, onNew, unplanned, onUnplanned }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const { view, date } = address;
  const buttonId = useId();
  const menuId = useId();
  // Open on one address only, so that going elsewhere closes it.
  const here = calendarAddress(address);
  const [openAt, setOpenAt] = useState<string>();
  if (openAt !== undefined && openAt !== here) setOpenAt(undefined);
  const open = openAt === here;
  // Only another year than this one is said.
  const month = formatPlainDate(date, {
    locale,
    options: { month: "long", year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" },
  });

  function title(shown: CalendarView) {
    const format = (day: PlainDate, options: Intl.DateTimeFormatOptions) =>
      formatPlainDate(day, { locale, options });
    if (shown === "month") return format(date, { month: "long", year: "numeric" });
    const days = viewDays(shown, date);
    // Only another year than this one is said.
    const year = days.at(-1)!.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric";
    if (shown === "day") {
      return format(date, { weekday: "short", day: "numeric", month: "long", year });
    }
    const short = { day: "numeric", month: "short" } as const;
    return `${format(days[0]!, short)} – ${format(days.at(-1)!, { ...short, year })}`;
  }

  /** For one of the widths if no view is given, else for all. */
  function controls(shown: CalendarView, className: string) {
    const { from, go } = steps;
    /** A real link, which also remembers where it leads. */
    const to = (target: CalendarAddress) => ({
      href: calendarAddress(target),
      onNavigate: () => go(target),
    });
    // The view that was asked for last, whose steps these are.
    const by = from.view ?? shown;
    const step = (direction: -1 | 1) =>
      to({ view: from.view, date: stepDate(by, from.date, direction) });
    return (
      <div className={`flex-wrap items-center gap-x-3 gap-y-3 ${className}`}>
        <div className="flex gap-1.5">
          <Link {...step(-1)} aria-label={t(`previous.${by}`)} className={linkClass}>
            <ChevronLeft aria-hidden="true" className="size-5" />
          </Link>
          <Link
            href={calendarAddress({ view: from.view })}
            onNavigate={() => go({ view: from.view, date: today })}
            className={linkClass}
          >
            {t("today")}
          </Link>
          <Link {...step(1)} aria-label={t(`next.${by}`)} className={linkClass}>
            <ChevronRight aria-hidden="true" className="size-5" />
          </Link>
        </div>
        {shown !== "month" && <ZoomButtons />}
        <nav aria-label={t("viewLabel")} className="flex gap-1.5">
          {views.map((value) => (
            <Link
              key={value}
              {...to({ view: value, date: from.date })}
              aria-current={value === shown ? "page" : undefined}
              className={linkClass}
            >
              {t(`view.${value}`)}
            </Link>
          ))}
        </nav>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        headerClassName="max-md:mb-4"
        actions={
          <>
            {/* Only the plus on phones, where the title needs the room. */}
            <Button
              data-new-event
              onClick={onNew}
              className="shrink-0 max-md:size-12 max-md:rounded-card max-md:px-0!"
            >
              <Plus aria-hidden="true" className="size-5" />
              <span className="max-md:sr-only">{t("newEntry")}</span>
            </Button>
            {/* Phones have it in the menu of the month. */}
            <HeaderQuickAdd className="max-md:hidden" />
          </>
        }
        popup={
          <CalendarMenu
            id={menuId}
            buttonId={buttonId}
            open={open}
            onClose={() => setOpenAt(undefined)}
            view={view}
            steps={steps}
            today={today}
            unplanned={unplanned}
            onUnplanned={onUnplanned}
          />
        }
      >
        <span className="md:hidden">
          <button
            id={buttonId}
            type="button"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpenAt(open ? undefined : here)}
            // Above what closes the menu, so that it can close it too.
            className={`-ml-1 inline-flex min-h-12 max-w-full cursor-pointer items-center gap-2 rounded-control px-1 text-left ${open ? "relative z-50" : ""}`}
          >
            <span className="min-w-0 break-words">{month}</span>
            <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
          </button>
        </span>
        <span className="max-md:hidden">{title(view ?? "week")}</span>
      </PageHeader>
      <div className="relative mb-4 max-md:mb-0">
        {view ? controls(view, "flex max-md:hidden") : controls("week", "hidden md:flex")}
        {/* In the gap below, on phones above, so that nothing moves. Always there,
            to be announced. */}
        <p
          role="status"
          className="absolute top-full left-0 text-xs leading-4 text-muted max-md:top-auto max-md:bottom-full"
        >
          {steps.pending && t("stepping")}
        </p>
        {view !== "month" && <ZoomKeys />}
      </div>
    </>
  );
}

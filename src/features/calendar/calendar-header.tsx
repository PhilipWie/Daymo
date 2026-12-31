"use client";

// The title with the days shown, the steps to before and after, and the switch
// between the views. All of them are links, so that back works.
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, viewDays, type CalendarAddress } from "./address";
import type { CalendarView } from "./types";
import type { Steps } from "./use-steps";
import { ZoomButtons, ZoomKeys } from "./zoom-controls";

const views = ["day", "week", "month"] as const;

const linkClass =
  "flex min-h-11 min-w-11 items-center justify-center rounded-control bg-control px-4 font-semibold text-text-strong hover:brightness-95 aria-[current]:bg-selected aria-[current]:text-on-selected";

type Props = { address: CalendarAddress; steps: Steps; today: PlainDate; onNew: () => void };

export function CalendarHeader({ address, steps, today, onNew }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const { view, date } = address;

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
      // On a phone, the steps and the zoom buttons fit one row also at 320 px.
      <div className={`flex-wrap items-center gap-x-2 gap-y-3 md:gap-x-3 ${className}`}>
        <div className="flex gap-1.5">
          <Link {...step(-1)} aria-label={t(`previous.${by}`)} className={`${linkClass} max-md:px-0`}>
            <ChevronLeft aria-hidden="true" className="size-5" />
          </Link>
          <Link
            href={calendarAddress({ view: from.view })}
            onNavigate={() => go({ view: from.view, date: today })}
            className={linkClass}
          >
            {t("today")}
          </Link>
          <Link {...step(1)} aria-label={t(`next.${by}`)} className={`${linkClass} max-md:px-0`}>
            <ChevronRight aria-hidden="true" className="size-5" />
          </Link>
        </div>
        {/* Beside the steps, where there is room on a phone. Not moved by CSS, so
            that the tab order is the order that is seen. */}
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
        actions={
          // Only the plus on phones, where the title needs the room.
          <Button data-new-event onClick={onNew} className="shrink-0 max-md:w-11 max-md:px-0!">
            <Plus aria-hidden="true" className="size-5" />
            <span className="max-md:sr-only">{t("form.new")}</span>
          </Button>
        }
      >
        {view ? (
          title(view)
        ) : (
          <>
            <span className="md:hidden">{title("day")}</span>
            <span className="max-md:hidden">{title("week")}</span>
          </>
        )}
      </PageHeader>
      <div className="relative mb-4">
        {view ? (
          controls(view, "flex")
        ) : (
          <>
            {controls("day", "flex md:hidden")}
            {controls("week", "hidden md:flex")}
          </>
        )}
        {/* In the gap below, so that nothing moves. Always there, to be announced. */}
        <p role="status" className="absolute top-full left-0 text-xs leading-4 text-muted">
          {steps.pending && t("stepping")}
        </p>
        {view !== "month" && <ZoomKeys />}
      </div>
    </>
  );
}

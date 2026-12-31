"use client";

// The title with the days shown, the steps to before and after, and the switch
// between the views. All of them are links, so that back works.
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { PageHeader } from "@/components/page-header";
import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, viewDays, type CalendarAddress } from "./address";
import type { CalendarView } from "./types";

const views = ["day", "week", "month"] as const;

const linkClass =
  "flex min-h-11 min-w-11 items-center justify-center rounded-control bg-control px-4 font-semibold text-text-strong hover:brightness-95 aria-[current]:bg-selected aria-[current]:text-on-selected";

type Props = { address: CalendarAddress; today: PlainDate };

export function CalendarHeader({ address, today }: Props) {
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
    const step = (direction: -1 | 1) =>
      calendarAddress({ view, date: stepDate(shown, date, direction) });
    return (
      <div className={`flex-wrap items-center gap-3 ${className}`}>
        <div className="flex gap-1.5">
          <Link href={step(-1)} aria-label={t(`previous.${shown}`)} className={linkClass}>
            <ChevronLeft aria-hidden="true" className="size-5" />
          </Link>
          <Link href={calendarAddress({ view })} className={linkClass}>
            {t("today")}
          </Link>
          <Link href={step(1)} aria-label={t(`next.${shown}`)} className={linkClass}>
            <ChevronRight aria-hidden="true" className="size-5" />
          </Link>
        </div>
        <nav aria-label={t("viewLabel")} className="flex gap-1.5">
          {views.map((value) => (
            <Link
              key={value}
              href={calendarAddress({ view: value, date })}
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
      <PageHeader>
        {view ? (
          title(view)
        ) : (
          <>
            <span className="md:hidden">{title("day")}</span>
            <span className="max-md:hidden">{title("week")}</span>
          </>
        )}
      </PageHeader>
      <div className="mb-4">
        {view ? (
          controls(view, "flex")
        ) : (
          <>
            {controls("day", "flex md:hidden")}
            {controls("week", "hidden md:flex")}
          </>
        )}
      </div>
    </>
  );
}

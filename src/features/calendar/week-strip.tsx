"use client";

// The days of the week above the day on a phone.
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, viewDays } from "./address";
import type { CalendarView } from "./types";
import type { Steps } from "./use-steps";

type Props = { view: CalendarView | null; date: PlainDate; today: PlainDate; steps: Steps };

export function WeekStrip({ view, date: chosen, today, steps }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const format = (date: PlainDate, options: Intl.DateTimeFormatOptions) =>
    formatPlainDate(date, { locale, options });

  return (
    <nav aria-label={t("weekStrip")} className="-mx-4 md:hidden">
      <ul className="grid grid-cols-7">
        {viewDays("week", chosen).map((date) => (
          <li key={date} className="min-w-0">
            <Link
              href={calendarAddress({ view, date })}
              onNavigate={() => steps.go({ view, date })}
              aria-current={date === chosen ? "date" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center rounded-control text-[0.8125rem] aria-[current]:bg-selected aria-[current]:text-on-selected ${
                date === today ? "bg-accent-soft text-accent-soft-ink" : "text-muted"
              }`}
            >
              {/* Not an `aria-label`, which would not contain the short weekday. */}
              <span className="sr-only">
                {format(date, { weekday: "long", day: "numeric", month: "long" })}
                {date === today && `, ${t("today")}`}
              </span>
              <span aria-hidden="true">{format(date, { weekday: "short" })}</span>
              <span aria-hidden="true" className="text-lg font-semibold">
                {Number(date.slice(8))}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

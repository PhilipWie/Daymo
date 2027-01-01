"use client";

// The days of the week above the days on a phone. Those on screen are one band.
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useRef } from "react";

import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, viewDays } from "./address";
import type { CalendarView } from "./types";
import type { Steps } from "./use-steps";
import { useSwipe } from "./use-swipe";

type Props = { view: CalendarView | null; date: PlainDate; today: PlainDate; steps: Steps };

export function WeekStrip({ view, date: chosen, today, steps }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const format = (date: PlainDate, options: Intl.DateTimeFormatOptions) =>
    formatPlainDate(date, { locale, options });
  const shown = viewDays(view === "3days" ? "3days" : "day", chosen);
  const router = useRouter();
  const nav = useRef<HTMLElement>(null);
  useSwipe(nav, (direction) => {
    const { from, go } = steps;
    const to = { view: from.view, date: stepDate("week", from.date, direction) };
    if (to.date === from.date) return;
    go(to);
    router.push(calendarAddress(to));
  });

  return (
    <nav ref={nav} aria-label={t("weekStrip")} className="-mx-4 data-swipes:[touch-action:pan-y_pinch-zoom] md:hidden">
      <ul className="grid grid-cols-7">
        {viewDays("week", chosen).map((date, index) => {
          const on = shown.includes(date);
          // The band may go on in the next week, which is not seen.
          const start = date === shown[0] ? "rounded-l-card" : "";
          const end = date === shown.at(-1) || index === 6 ? "rounded-r-card" : "";
          return (
            <li key={date} className="min-w-0">
              <Link
                href={calendarAddress({ view, date })}
                onNavigate={() => steps.go({ view, date })}
                aria-current={date === chosen ? "date" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center text-[0.8125rem] ${
                  on ? `bg-accent-soft text-accent-soft-ink ${start} ${end}` : "rounded-card text-muted"
                }`}
              >
                {/* Not an `aria-label`, which would not contain the short weekday. */}
                <span className="sr-only">
                  {format(date, { weekday: "long", day: "numeric", month: "long" })}
                  {date === today && `, ${t("today")}`}
                  {on && `, ${t("shown")}`}
                </span>
                <span aria-hidden="true">{format(date, { weekday: "short" })}</span>
                <span
                  aria-hidden="true"
                  data-today={date === today || undefined}
                  className={`border-b-[3px] text-lg leading-6 font-semibold ${on ? "" : "text-text"} ${
                    date === today ? "border-current" : "border-transparent"
                  }`}
                >
                  {Number(date.slice(8))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

"use client";

// The month on a phone: it fills the screen, and each day is one link with its
// entries as small blocks.
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";

import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress } from "./address";
import type { AgendaItem } from "./agenda";
import { entryColors, itemKey } from "./entry";
import { fitLines, linesThatFit } from "./month-fit";
import { CalendarLink } from "./navigation";
import { stepBy, type Steps } from "./use-steps";
import { useSwipe } from "./use-swipe";

/** The room for entries on a usual phone, until it is measured. In rem. */
const USUAL = 3;

/** For 1 to `MAX_LINES` lines of an entry, written out for Tailwind to find them. */
const clamps = [
  "block truncate",
  "line-clamp-2 hyphens-auto wrap-break-word",
  "line-clamp-3 hyphens-auto wrap-break-word",
  "line-clamp-4 hyphens-auto wrap-break-word",
];

type Props = {
  days: { date: PlainDate; items: AgendaItem[] }[];
  /** The chosen day, whose month is shown. */
  date: PlainDate;
  today: PlainDate;
  steps: Steps;
  /** The entries are not there yet. */
  loading?: boolean;
};

export function PhoneMonth({ days, date: chosen, today, steps, loading }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const format = (date: PlainDate, options: Intl.DateTimeFormatOptions) =>
    formatPlainDate(date, { locale, options });
  const area = useRef<HTMLDivElement>(null);
  useSwipe(area, (direction) => stepBy("month", direction, steps));

  // All weeks are equally high, so the first day stands for all.
  const room = useRef<HTMLSpanElement>(null);
  const [height, setHeight] = useState(USUAL);
  const first = days[0]?.date;
  useLayoutEffect(() => {
    const element = room.current!;
    const measure = () => {
      // Not while hidden, on a wide screen. One px less, as the height is rounded.
      if (!element.clientHeight) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setHeight((element.clientHeight - 1) / rem);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [first]);

  const weeks = Array.from({ length: days.length / 7 }, (_, week) => days.slice(week * 7, week * 7 + 7));

  return (
    <div
      ref={area}
      data-phone-month
      className="-mx-4 flex grow flex-col px-0.5 data-swipes:[touch-action:pan-y_pinch-zoom] md:hidden"
    >
      <div aria-hidden="true" className="grid grid-cols-7">
        {days.slice(0, 7).map(({ date }) => (
          <div key={date} className="py-1 text-center text-[0.8125rem] text-muted">
            {format(date, { weekday: "short" })}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]!.date} data-week className="grid min-h-16 flex-1 grid-cols-7 border-t border-border">
          {week.map(({ date, items }) => {
            const current = date === today;
            const outside = date.slice(0, 7) !== chosen.slice(0, 7);
            const { shown, more } = fitLines(items.length, linesThatFit(height, items.length));
            return (
              <CalendarLink
                key={date}
                href={calendarAddress({ view: "day", date })}
                // No count that may be wrong.
                aria-label={
                  loading
                    ? format(date, { weekday: "long", day: "numeric", month: "long" })
                    : t("dayCount", {
                        day: format(date, { weekday: "long", day: "numeric", month: "long" }),
                        count: items.length,
                      })
                }
                aria-current={current ? "date" : undefined}
                className="relative min-w-0 rounded-item select-none [-webkit-touch-callout:none] focus-visible:-outline-offset-3"
              >
                {/* Out of the flow, so that the entries have no say in the height of the week. */}
                <span aria-hidden="true" className="absolute inset-0 flex flex-col items-center px-0.5 pt-1 pb-0.5">
                  <span
                    data-number
                    className={`grid h-6 min-w-6.5 shrink-0 place-items-center rounded-item px-1 ${
                      current
                        ? "bg-accent font-semibold text-on-accent"
                        : outside
                          ? "text-muted"
                          : "font-semibold"
                    }`}
                  >
                    {Number(date.slice(8))}
                  </span>
                  <span
                    ref={date === first ? room : undefined}
                    className="mt-0.5 flex min-h-0 w-full flex-1 flex-col gap-0.5 overflow-hidden text-xs leading-4 font-semibold"
                  >
                    {shown.map((lines, index) => {
                      const item = items[index]!;
                      const done = item.kind !== "task" && item.event.block?.completed;
                      const pending = item.kind === "task" ? item.task.pending : item.event.pending;
                      return (
                        <span
                          key={itemKey(item)}
                          data-entry
                          className={`shrink-0 rounded-chip px-0.5 py-0.5 ${entryColors(item)} ${done ? "line-through" : ""} ${pending ? "opacity-60" : ""}`}
                        >
                          <span className={clamps[lines - 1]}>
                            {item.kind === "task" ? item.task.title : item.event.title}
                          </span>
                        </span>
                      );
                    })}
                    {more > 0 && <span className="px-0.5 text-muted">{t("more", { count: more })}</span>}
                  </span>
                </span>
              </CalendarLink>
            );
          })}
        </div>
      ))}
    </div>
  );
}

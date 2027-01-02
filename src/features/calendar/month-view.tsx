"use client";

// The whole weeks of a month, from `md` up. A phone has `phone-month.tsx`.
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";

import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress } from "./address";
import type { AgendaItem } from "./agenda";
import type { NewAt } from "./opening";
import { Entry, itemKey, type OpenEvent } from "./entry";
import { useFreePlace } from "./free-place";
import { CELL_LINES, cellLines } from "./month-fit";
import { CalendarLink } from "./navigation";
import { useDrag } from "./use-drag";

type Props = {
  days: { date: PlainDate; items: AgendaItem[] }[];
  /** The chosen day, whose month is shown. */
  date: PlainDate;
  today: PlainDate;
  onOpen: OpenEvent;
  /** For a click on the free space of a cell. */
  onNew: (at: NewAt) => void;
  /** The entries are not there yet. */
  loading?: boolean;
};

export function MonthView({ days, date: chosen, today, onOpen, onNew, loading }: Props) {
  const free = useFreePlace();
  const { preview } = useDrag();
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const long = (date: PlainDate) =>
    formatPlainDate(date, { locale, options: { weekday: "long", day: "numeric", month: "long" } });

  // The weeks share the height of the window, so a lower one has fewer lines.
  // All cells are equally high, so the first one stands for all.
  const room = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(CELL_LINES);
  const first = days[0]?.date;
  useLayoutEffect(() => {
    const element = room.current!;
    const measure = () => {
      // Not while hidden, on a phone.
      if (!element.clientHeight) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setLines(cellLines(element.clientHeight / rem));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [first]);

  return (
    <div className="pb-3 max-md:hidden md:flex md:grow md:flex-col">
      <div aria-hidden="true" className="grid grid-cols-7 md:gap-1 lg:gap-1.5">
        {days.slice(0, 7).map(({ date }) => (
          <div key={date} className="py-1 text-center text-muted md:px-2 md:text-left">
            {formatPlainDate(date, { locale, options: { weekday: "short" } })}
          </div>
        ))}
      </div>
      <div className="grid grow auto-rows-fr grid-cols-7 md:gap-1 lg:gap-1.5">
        {days.map(({ date, items }) => {
          const current = date === today;
          const outside = date.slice(0, 7) !== chosen.slice(0, 7);
          const number = `grid h-6 min-w-7.5 place-items-center rounded-item px-1 ${
            current
              ? "bg-accent font-semibold text-on-accent"
              : outside
                ? "text-muted"
                : "font-semibold"
          }`;
          const shown = items.length > lines ? items.slice(0, lines - 1) : items;
          const more = items.length - shown.length;
          const over = preview?.type === "days" && preview.days.includes(date);
          return (
            <section
              key={date}
              data-drop-day={date}
              data-drop-over={over || undefined}
              aria-labelledby={`month-${date}`}
              {...free(() => onNew({ day: date }))}
              className={`flex min-w-0 flex-col gap-0.5 rounded-control md:min-h-15 md:p-1 lg:p-1.5 ${
                current ? "bg-surface-active" : outside ? "" : "md:bg-control-soft"
              }`}
            >
              <h2 id={`month-${date}`} className="flex">
                <CalendarLink
                  href={calendarAddress({ view: "day", date })}
                  aria-label={loading ? long(date) : t("dayCount", { day: long(date), count: items.length })}
                  aria-current={current ? "date" : undefined}
                  className="flex rounded-item"
                >
                  <span className={number}>{Number(date.slice(8))}</span>
                </CalendarLink>
              </h2>
              {/* Out of the flow, so that the entries have no say in the height of the week. */}
              <div ref={date === first ? room : undefined} className="relative min-h-6 flex-1">
                <div className="absolute inset-0">
                  {over && preview.days[0] === date && (
                    <p
                      aria-hidden="true"
                      data-preview
                      className="absolute inset-x-0 top-0 z-10 truncate rounded-chip bg-surface text-sm font-semibold"
                    >
                      {preview.text}
                    </p>
                  )}
                  {items.length > 0 && (
                    <ul aria-label={t("itemList")} className="flex flex-col gap-0.5">
                      {shown.map((item) => (
                        <li key={itemKey(item)} className="min-w-0">
                          {/* Lower than elsewhere, so that a low window has two lines. */}
                          <Entry item={item} onOpen={onOpen} className="md:min-h-6!" />
                        </li>
                      ))}
                      {more > 0 && (
                        <li>
                          <CalendarLink
                            href={calendarAddress({ view: "day", date })}
                            className="flex min-h-6 items-center px-2 text-sm font-semibold underline"
                          >
                            <span aria-hidden="true">{t("more", { count: more })}</span>
                            <span className="sr-only">{t("moreLabel", { count: more, day: long(date) })}</span>
                          </CalendarLink>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

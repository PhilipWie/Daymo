"use client";

// The whole weeks of a month, from `md` up. A phone has `phone-month.tsx`.
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress } from "./address";
import type { AgendaItem } from "./agenda";
import type { NewAt } from "./draft";
import { Entry, itemKey, type OpenEvent } from "./entry";
import { useFreePlace } from "./free-place";
import { useDrag } from "./use-drag";

/** A cell has room for this many lines. With more items, the last one counts the rest. */
const LINES = 3;

type Props = {
  days: { date: PlainDate; items: AgendaItem[] }[];
  /** The chosen day, whose month is shown. */
  date: PlainDate;
  today: PlainDate;
  onOpen: OpenEvent;
  /** For a click on the free space of a cell. */
  onNew: (at: NewAt) => void;
};

export function MonthView({ days, date: chosen, today, onOpen, onNew }: Props) {
  const free = useFreePlace();
  const { preview } = useDrag();
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const long = (date: PlainDate) =>
    formatPlainDate(date, { locale, options: { weekday: "long", day: "numeric", month: "long" } });

  return (
    <div className="bg-surface shadow-card max-md:hidden md:rounded-panel md:border md:border-border md:p-4">
      <div aria-hidden="true" className="grid grid-cols-7 md:gap-1.5">
        {days.slice(0, 7).map(({ date }) => (
          <div key={date} className="py-1 text-center text-muted md:px-2.5 md:text-left">
            {formatPlainDate(date, { locale, options: { weekday: "short" } })}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 md:gap-1.5">
        {days.map(({ date, items }) => {
          const current = date === today;
          const outside = date.slice(0, 7) !== chosen.slice(0, 7);
          const number = `grid h-7 min-w-7.5 place-items-center rounded-item px-1 ${
            current
              ? "bg-accent font-semibold text-on-accent"
              : outside
                ? "text-muted"
                : "font-semibold"
          }`;
          const shown = items.length > LINES ? items.slice(0, LINES - 1) : items;
          const more = items.length - shown.length;
          const over = preview?.type === "days" && preview.days.includes(date);
          return (
            <section
              key={date}
              data-drop-day={date}
              data-drop-over={over || undefined}
              aria-labelledby={`month-${date}`}
              {...free(() => onNew({ day: date }))}
              className={`flex min-w-0 flex-col gap-1 rounded-control md:min-h-32 md:p-2 ${
                current ? "bg-surface-active" : outside ? "" : "md:bg-background"
              }`}
            >
              <h2 id={`month-${date}`} className="flex">
                <Link
                  href={calendarAddress({ view: "day", date })}
                  aria-label={t("dayCount", { day: long(date), count: items.length })}
                  aria-current={current ? "date" : undefined}
                  className="flex rounded-item"
                >
                  <span className={number}>{Number(date.slice(8))}</span>
                </Link>
              </h2>
              {over && preview.days[0] === date && (
                <p aria-hidden="true" data-preview className="truncate text-sm font-semibold">
                  {preview.text}
                </p>
              )}
              {items.length > 0 && (
                <ul aria-label={t("itemList")} className="flex flex-col gap-1">
                  {shown.map((item) => (
                    <li key={itemKey(item)} className="min-w-0">
                      <Entry item={item} onOpen={onOpen} />
                    </li>
                  ))}
                  {more > 0 && (
                    <li>
                      <Link
                        href={calendarAddress({ view: "day", date })}
                        className="flex min-h-7 items-center px-2 text-sm font-semibold underline"
                      >
                        <span aria-hidden="true">{t("more", { count: more })}</span>
                        <span className="sr-only">{t("moreLabel", { count: more, day: long(date) })}</span>
                      </Link>
                    </li>
                  )}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

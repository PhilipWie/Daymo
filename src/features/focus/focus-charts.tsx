"use client";

// The charts of the focus page, in plain SVG and tables. Each says its values to
// a screen reader too.
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { fillClasses } from "@/components/ui/color-dot";
import { busiestHours, shownHours, type FocusSums } from "@/lib/focus-stats";
import { formatPlainDate, type PlainDate } from "@/lib/format";
import { colorName } from "@/lib/project-colors";

import { useDuration } from "./task-focus";

const minutesOf = (seconds: number) => Math.floor(seconds / 60);
const short = (seconds: number) => {
  const minutes = minutesOf(seconds);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};

function Chart({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: (titleId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="font-semibold">
          {title}
        </h2>
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
      {children(id)}
    </section>
  );
}

const HEIGHT = 140;
/** Of the highest bar, below its value. */
const BAR = 118;

export function PerDay({ days, today }: { days: FocusSums["days"]; today: PlainDate }) {
  const t = useTranslations("Focus.stats");
  const locale = useLocale();
  const duration = useDuration();
  const month = days.length > 7;
  const most = Math.max(...days.map(({ seconds }) => seconds), 1);
  // A month has no room for every value, so only its highest day has one.
  const highest = days.findIndex(({ seconds }) => seconds === most);
  const format = (date: PlainDate, options: Intl.DateTimeFormatOptions) =>
    formatPlainDate(date, { locale, options });

  return (
    <Chart title={t("perDay")} note={t("inHours")}>
      {(titleId) => (
        <ol aria-labelledby={titleId} className="flex">
          {days.map(({ date, seconds }, index) => {
            const height = seconds ? Math.max((seconds / most) * BAR, 2) : 0;
            const day = index + 1;
            const name = t("value", {
              name: format(date, { weekday: "long", day: "numeric", month: "long" }),
              value: seconds ? duration(minutesOf(seconds)) : t("nothing"),
            });
            // At an edge, a value goes to the inside, where there is room.
            const edge = index < 3 ? "start" : index > days.length - 4 ? "end" : "middle";
            return (
              <li key={date} title={name} className="min-w-0 flex-1">
                <span className="sr-only">{name}</span>
                <svg aria-hidden="true" height={HEIGHT} className="w-full overflow-visible">
                  {height > 0 && (
                    <rect
                      x={month ? "15%" : "50%"}
                      y={HEIGHT - height}
                      width={month ? "70%" : 18}
                      height={height}
                      rx={2}
                      transform={month ? undefined : "translate(-9 0)"}
                      className="fill-accent"
                    />
                  )}
                  {minutesOf(seconds) > 0 && (!month || index === highest) && (
                    <text
                      x="50%"
                      y={HEIGHT - height - 6}
                      textAnchor={month ? edge : "middle"}
                      className="fill-text text-[0.8125rem] font-semibold tabular-nums"
                    >
                      {short(seconds)}
                    </text>
                  )}
                  <line x1="0" x2="100%" y1={HEIGHT} y2={HEIGHT} className="stroke-border" />
                </svg>
                <span
                  aria-hidden="true"
                  className={`flex h-6 items-end justify-center text-[0.8125rem] whitespace-nowrap ${date === today ? "font-semibold text-text-strong" : "text-muted"}`}
                >
                  {!month
                    ? format(date, { weekday: "short" })
                    : (day === 1 || day % 5 === 0) && day}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Chart>
  );
}

export function ByProject({ projects }: { projects: FocusSums["projects"] }) {
  const t = useTranslations("Focus.stats");
  const duration = useDuration();
  const most = Math.max(...projects.map(({ seconds }) => seconds), 1);

  return (
    <Chart title={t("byProject")}>
      {(titleId) => (
        <ul aria-labelledby={titleId} className="flex flex-col gap-3">
          {projects.map(({ id, name, color, seconds }) => (
            <li key={id ?? ""} className="flex flex-col gap-1">
              <p className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">{name ?? t("noProject")}</span>
                <span className="shrink-0 text-muted tabular-nums">
                  {duration(minutesOf(seconds))}
                </span>
              </p>
              <svg aria-hidden="true" className="h-2.5 w-full">
                <rect
                  width={`${(seconds / most) * 100}%`}
                  height="100%"
                  rx={2}
                  className={fillClasses[colorName(color ?? "")]}
                />
              </svg>
            </li>
          ))}
        </ul>
      )}
    </Chart>
  );
}

/** From none to most, the same in the grid and in its legend. */
const shades = ["bg-control-soft", "bg-accent/35", "bg-accent/65", "bg-accent"];

export function TimesOfDay({ hours }: { hours: FocusSums["hours"] }) {
  const t = useTranslations("Focus.stats");
  const locale = useLocale();
  const duration = useDuration();
  const columns = shownHours(hours);
  const busiest = busiestHours(hours);
  const most = Math.max(...hours.flat(), 1);
  // 1 January 2024 was a Monday.
  const weekday = (index: number, style: "short" | "long") =>
    formatPlainDate(`2024-01-0${index + 1}`, { locale, options: { weekday: style } });

  return (
    <Chart title={t("times")} note={busiest && t("busiest", busiest)}>
      {(titleId) => (
        <>
          {/* The last label may be wider than its narrow column. */}
          <div className="overflow-x-clip">
            <table
              aria-labelledby={titleId}
              className="w-full table-fixed border-separate border-spacing-px sm:border-spacing-0.5"
            >
              <thead>
                <tr>
                  <td className="w-7" />
                  {columns.map((hour) => (
                    <th
                      key={hour}
                      scope="col"
                      className="h-5 p-0 text-left text-[0.8125rem] font-normal whitespace-nowrap text-muted"
                    >
                      <span aria-hidden="true" className={hour % 3 === 0 ? "" : "hidden"}>
                      {hour}
                    </span>
                    <span className="sr-only">{t("hour", { hour })}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {hours.map((day, index) => (
                  <tr key={index}>
                    <th scope="row" className="p-0 text-left text-[0.8125rem] font-normal text-muted">
                      <span aria-hidden="true">{weekday(index, "short")}</span>
                      <span className="sr-only">{weekday(index, "long")}</span>
                    </th>
                    {columns.map((hour) => {
                      const seconds = day[hour]!;
                      const level = seconds ? Math.ceil((seconds / most) * 3) : 0;
                      const value = seconds ? duration(minutesOf(seconds)) : t("nothing");
                      return (
                        <td
                          key={hour}
                          title={t("cell", { day: weekday(index, "long"), hour, value })}
                          className="p-0"
                        >
                          <div data-level={level} className={`h-5 rounded-[0.25rem] ${shades[level]}`}>
                            <span className="sr-only">{value}</span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p aria-hidden="true" className="flex items-center gap-1 text-[0.8125rem] text-muted">
            <span className="mr-1">{t("less")}</span>
            {shades.map((shade) => (
              <span key={shade} className={`size-3 rounded-[0.1875rem] ${shade}`} />
            ))}
            <span className="ml-1">{t("more")}</span>
          </p>
        </>
      )}
    </Chart>
  );
}

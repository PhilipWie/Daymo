"use client";

// The calendar page: the header, and the day, week or month.
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { today as todayIn } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { viewDays, type CalendarAddress } from "./address";
import { agendaDays } from "./agenda";
import { CalendarHeader } from "./calendar-header";
import { EventDialog } from "./event-dialog";
import { MonthView } from "./month-view";
import { openingHour } from "./opening";
import { TimeGrid } from "./time-grid";
import type { CalendarSnapshot, CalendarView as View } from "./types";
import { useCalendar } from "./use-calendar";
import { useFollowToday } from "./use-follow-today";
import { useShortcuts } from "./use-shortcuts";
import { useSteps } from "./use-steps";
import { WeekStrip } from "./week-strip";

type Props = {
  /** As the server rendered the page. */
  snapshot: CalendarSnapshot;
  address: CalendarAddress;
  /** The address has no date, so it means today. */
  followsToday: boolean;
  /** The server's time, for the first render. */
  now: number;
};

export function CalendarView({ snapshot: rendered, address, followsToday, now: serverNow }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const now = useNow(serverNow);
  const today = todayIn(now, rendered.timeZone);
  const snapshot = useCalendar(rendered, today);
  const { events, tasks, timeZone } = snapshot;
  // In the zone as last read.
  const current = todayIn(now, timeZone);
  const { view, date } = address;
  useFollowToday(followsToday, date, current);
  const steps = useSteps(address);
  useShortcuts(steps, current);
  const [openId, setOpenId] = useState<string>();
  const open = events.find((event) => event.id === openId);
  // Gone, so that it does not open again by itself if it comes back.
  if (openId !== undefined && !open) setOpenId(undefined);

  const local = localTimeAt(now, timeZone);
  const nowMinute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  const agenda = (days: PlainDate[]) => agendaDays(events, tasks, days, { locale, timeZone });

  function isEmpty(shown: View) {
    // Not the days of the months beside it.
    const days = viewDays(shown, date).filter(
      (day) => shown !== "month" || day.slice(0, 7) === date.slice(0, 7),
    );
    return agenda(days).every(({ items }) => items.length === 0);
  }
  const hint = (shown: View, className = "") =>
    isEmpty(shown) && <p className={`mb-2 text-muted ${className}`}>{t(`empty.${shown}`)}</p>;

  function grid(shown: "day" | "week", className: string) {
    const days = viewDays(shown, date);
    return (
      <TimeGrid
        // Other days open at their own hour.
        key={`${shown} ${days[0]}`}
        days={agenda(days)}
        events={events}
        timeZone={timeZone}
        today={current}
        chosen={date}
        nowMinute={nowMinute}
        openAt={openingHour(events, days, timeZone, now)}
        onOpen={(event) => setOpenId(event.id)}
        className={className}
      />
    );
  }

  const gridHeight = "h-[calc(100dvh-15rem)] min-h-96";
  const phoneHeight = "h-[calc(100dvh-23rem)] min-h-80 md:h-[calc(100dvh-15rem)]";

  return (
    <div data-wide>
      <CalendarHeader address={address} steps={steps} today={current} />
      {view === "month" ? (
        <>
          {hint("month")}
          <MonthView
            days={agenda(viewDays("month", date))}
            date={date}
            today={current}
            onOpen={(event) => setOpenId(event.id)}
          />
        </>
      ) : view === "week" ? (
        <>
          {hint("week")}
          {grid("week", gridHeight)}
        </>
      ) : (
        <>
          {/* Without a view, CSS alone says which of the two is seen. */}
          <div className={`flex flex-col gap-3 ${view ? "" : "md:hidden"}`}>
            <WeekStrip view={view} date={date} today={current} steps={steps} />
            <div>
              {hint("day")}
              {grid("day", phoneHeight)}
            </div>
          </div>
          {!view && (
            <div className="max-md:hidden">
              {hint("week")}
              {grid("week", gridHeight)}
            </div>
          )}
        </>
      )}
      <EventDialog
        event={open}
        timeZone={timeZone}
        onClose={() => setOpenId(undefined)}
      />
    </div>
  );
}

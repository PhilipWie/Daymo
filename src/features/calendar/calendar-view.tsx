"use client";

// The calendar page: the header, and the day, week or month.
import { useLocale, useTranslations } from "next-intl";

import { usePlanning } from "@/features/planning/planning-provider";
import { today as todayIn } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { viewDays, type CalendarAddress } from "./address";
import { agendaDays } from "./agenda";
import { CalendarHeader } from "./calendar-header";
import { useCalendarContext } from "./calendar-provider";
import { DropQuestionDialog } from "./drop-question";
import { MonthView } from "./month-view";
import { newEventAt, openingHour } from "./opening";
import { TimeGrid } from "./time-grid";
import { Unplanned } from "./unplanned";
import type { CalendarSnapshot, EventView, CalendarView as View } from "./types";
import { useCalendar } from "./use-calendar";
import { DragContext, useCalendarDrag } from "./use-drag";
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
  const { events: editing } = useCalendarContext();

  const planning = usePlanning();
  const { drag, question, closeQuestion } = useCalendarDrag(snapshot);
  const open = (event: EventView) => {
    const { block } = event;
    if (block) return planning.openBlock(block, timeZone, true);
    editing.openEvent(event, snapshot.series[event.id]);
  };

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
    isEmpty(shown) && !snapshot.tooMany && <p className={`mb-2 text-muted ${className}`}>{t(`empty.${shown}`)}</p>;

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
        onOpen={open}
        onNew={editing.openNew}
        className={className}
      />
    );
  }

  /** Below the grid. A day other than today is where its tasks are planned. */
  const unplanned = (day?: PlainDate) =>
    snapshot.unplanned && (
      <Unplanned
        {...snapshot.unplanned}
        onPlan={(task) => planning.planTask(task, timeZone, day === current ? {} : { day })}
      />
    );

  const gridHeight = "h-[calc(100dvh-15rem)] min-h-96";
  const phoneHeight = "h-[calc(100dvh-23rem)] min-h-80 md:h-[calc(100dvh-15rem)]";

  return (
    <DragContext value={drag}>
    <div data-wide>
      <CalendarHeader
        address={address}
        steps={steps}
        today={current}
        onNew={() => editing.openNew(newEventAt(view, date, current, followsToday))}
      />
      {snapshot.tooMany && (
        <p role="alert" className="mb-2 rounded-control border border-danger-ink bg-surface p-3">
          {t("tooMany")}
        </p>
      )}
      {view === "month" ? (
        <>
          {hint("month")}
          <MonthView
            days={agenda(viewDays("month", date))}
            date={date}
            today={current}
            onOpen={open}
            onNew={editing.openNew}
          />
        </>
      ) : view === "week" ? (
        <>
          {hint("week")}
          {grid("week", gridHeight)}
          {unplanned()}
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
          {unplanned(view || !followsToday ? date : undefined)}
        </>
      )}
      <DropQuestionDialog question={question} onClose={closeQuestion} />
    </div>
    </DragContext>
  );
}

"use client";

// The calendar page: the header, and the day, three days, week or month.
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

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
import { PhoneMonth } from "./phone-month";
import { TimeGrid } from "./time-grid";
import { Unplanned } from "./unplanned";
import { UnplannedSheet } from "./unplanned-sheet";
import type { CalendarSnapshot, EventView, CalendarView as View } from "./types";
import { useCalendar } from "./use-calendar";
import { DragContext, useCalendarDrag } from "./use-drag";
import { useFollowToday } from "./use-follow-today";
import { useShortcuts } from "./use-shortcuts";
import { stepBy, useSteps } from "./use-steps";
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
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  // The list beside the grid stays as chosen while views and dates change.
  const [listOpen, setListOpen] = useState(false);
  const listId = useId();
  const listButtonId = useId();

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

  function grid(shown: "day" | "3days" | "week", className: string) {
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
        // By the days of the view.
        onSwipe={shown === "week" ? undefined : (direction) => stepBy(shown, direction, steps, router)}
        className={className}
      />
    );
  }

  /** A day other than today is where its tasks are planned. */
  const plan = (task: Parameters<typeof planning.planTask>[0], day?: PlainDate) =>
    planning.planTask(task, timeZone, day === current ? {} : { day });
  // The week and the month have no day of their own.
  const planDay =
    view === "week" || view === "month" || (!view && followsToday) ? undefined : date;

  const monthDays = view === "month" ? agenda(viewDays("month", date)) : [];

  function closeList() {
    document.getElementById(listButtonId)?.focus();
    setListOpen(false);
  }

  // From `md` up the grid fills the window, on a phone what is above the tab bar.
  const gridHeight =
    "max-md:h-[calc(100dvh-15rem)] max-md:min-h-96 md:h-0 md:min-h-64 md:grow";
  const narrowHeight = "h-0 grow max-md:min-h-80 md:min-h-64";
  const narrow = view === "3days" ? "3days" : "day";
  const fills = view !== "week";

  return (
    <DragContext value={drag}>
    <div
      data-wide
      // A message at the bottom covers less of the grid, not a part of it.
      className={`md:-mb-10 md:flex md:min-h-[calc(100dvh-2.25rem-env(safe-area-inset-top)-var(--message-space))] md:flex-col ${
        fills
          ? "max-md:-mb-8 max-md:flex max-md:min-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-md:flex-col"
          : ""
      }`}
    >
      <CalendarHeader
        address={address}
        steps={steps}
        today={current}
        onNew={() => editing.openNew(newEventAt(view, date, current, followsToday))}
        unplanned={snapshot.unplanned?.total}
        onUnplanned={() => setSheet(true)}
        list={{
          id: listId,
          buttonId: listButtonId,
          open: listOpen,
          onToggle: () => setListOpen(!listOpen),
        }}
      />
      {snapshot.tooMany && (
        <p role="alert" className="mb-2 rounded-control border border-danger-ink bg-surface p-3">
          {t("tooMany")}
        </p>
      )}
      {/* As high as what is left, and not lower than the grid can be. */}
      <div className="max-md:contents md:flex md:grow md:basis-0 md:gap-3 lg:gap-4">
        <div className="max-md:contents md:flex md:min-w-0 md:flex-1 md:flex-col">
          {view === "month" ? (
            <>
              {hint("month")}
              <MonthView
                days={monthDays}
                date={date}
                today={current}
                onOpen={open}
                onNew={editing.openNew}
              />
              <PhoneMonth days={monthDays} date={date} today={current} steps={steps} />
            </>
          ) : view === "week" ? (
            <>
              {hint("week")}
              {grid("week", gridHeight)}
            </>
          ) : (
            <>
              {/* Without a view, CSS alone says which of the two is seen. */}
              <div className={`flex grow flex-col gap-3 ${view ? "" : "md:hidden"}`}>
                <WeekStrip view={view} date={date} today={current} steps={steps} />
                <div className="flex grow flex-col">
                  {hint(narrow)}
                  {grid(narrow, narrowHeight)}
                </div>
              </div>
              {!view && (
                <div className="max-md:hidden md:flex md:grow md:flex-col">
                  {hint("week")}
                  {grid("week", gridHeight)}
                </div>
              )}
            </>
          )}
        </div>
        {snapshot.unplanned && (
          // Its content is out of the flow, so that a long list scrolls.
          <div id={listId} hidden={!listOpen} className="relative w-52 shrink-0 max-md:hidden lg:w-64">
            {listOpen && (
              <div className="absolute inset-0 mb-3 overflow-y-auto overscroll-contain rounded-panel bg-control-soft p-3">
                <Unplanned
                  {...snapshot.unplanned}
                  onPlan={(task) => plan(task, planDay)}
                  onClose={closeList}
                />
              </div>
            )}
          </div>
        )}
      </div>
      <UnplannedSheet
        open={sheet}
        onClose={() => setSheet(false)}
        unplanned={snapshot.unplanned}
        onPlan={(task) => {
          setSheet(false);
          plan(task, planDay);
        }}
      />
      <DropQuestionDialog question={question} onClose={closeQuestion} />
    </div>
    </DragContext>
  );
}

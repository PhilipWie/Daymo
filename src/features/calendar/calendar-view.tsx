"use client";

// The calendar page: the header, and the day, three days, week or month.
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { usePlanning } from "@/features/planning/planning-provider";
import { today as todayIn } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { knownZone, localTimeAt } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { loadRange, viewDays, type CalendarAddress } from "./address";
import { agendaDays } from "./agenda";
import { CalendarHeader } from "./calendar-header";
import { useCalendarContext } from "./calendar-provider";
import { DropQuestionDialog } from "./drop-question";
import { MonthView } from "./month-view";
import { InCalendar } from "./navigation";
import { newEventAt, openingHour } from "./opening";
import { PhoneMonth } from "./phone-month";
import { newestOf, rangeKey } from "./state";
import { TimeGrid } from "./time-grid";
import { Unplanned } from "./unplanned";
import { UnplannedSheet } from "./unplanned-sheet";
import type { CalendarSnapshot, EventView, CalendarView as View } from "./types";
import { useCalendar } from "./use-calendar";
import { DragContext, useCalendarDrag } from "./use-drag";
import { useReadAhead } from "./use-read-ahead";
import { useShortcuts } from "./use-shortcuts";
import { useTrackpadSwipe } from "./use-trackpad-swipe";
import { stepBy, useSteps } from "./use-steps";
import { WeekStrip } from "./week-strip";

type Props = {
  /** As the server rendered the page. */
  snapshot: CalendarSnapshot;
  address: CalendarAddress;
  /** The address has no date, so it means today, and the one of `address` does not count. */
  followsToday: boolean;
  /** The server's time, for the first render. */
  now: number;
};

export function CalendarView({ snapshot: rendered, address, followsToday, now: serverNow }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const now = useNow(serverNow);
  const { store, problem, reload, events: editing } = useCalendarContext();
  // Today in the zone as last read.
  const current = todayIn(now, knownZone(newestOf(store, rendered).timeZone));
  const { view } = address;
  const date = followsToday ? current : address.date;
  const range = loadRange({ view, date });
  const snapshot = useCalendar(rendered, current, range);
  const { events, tasks, timeZone, missing } = snapshot;
  useReadAhead(view, date);
  const failed = missing && problem?.key === rangeKey(range) ? problem : null;
  const steps = useSteps({ view, date });
  useShortcuts(steps, current);
  const swiped = useTrackpadSwipe((direction) => stepBy(view ?? "week", direction, steps));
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
    !missing && isEmpty(shown) && !snapshot.tooMany && <p className={`mb-2 text-muted ${className}`}>{t(`empty.${shown}`)}</p>;

  function grid(shown: "day" | "3days" | "week", className: string) {
    const days = viewDays(shown, date);
    return (
      <TimeGrid
        // Other days open at their own hour, also once their entries are there.
        key={`${shown} ${days[0]} ${missing ?? ""}`}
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
        onSwipe={shown === "week" ? undefined : (direction) => stepBy(shown, direction, steps)}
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
    <InCalendar value>
    <DragContext value={drag}>
    <div
      data-wide
      className={`md:-mb-10 md:flex md:min-h-[calc(100dvh-2.25rem-env(safe-area-inset-top))] md:flex-col ${
        fills
          ? "max-md:-mb-8 max-md:flex max-md:min-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-md:flex-col"
          : ""
      }`}
    >
      <CalendarHeader
        address={{ view, date }}
        loading={!!missing && !failed}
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
      {failed && (
        <div
          role="alert"
          className="mb-2 flex flex-wrap items-center gap-3 rounded-control border border-danger-ink bg-surface p-3"
        >
          <p className="grow">{t(failed.signedOut ? "notLoaded.signedOut" : "notLoaded.text")}</p>
          {failed.signedOut ? (
            <Link href="/login" className="font-semibold underline">
              {t("notLoaded.login")}
            </Link>
          ) : (
            <Button variant="secondary" onClick={() => void reload()}>
              {t("notLoaded.retry")}
            </Button>
          )}
        </div>
      )}
      {/* As high as what is left, and not lower than the grid can be. */}
      <div
        aria-busy={(missing && !failed) || undefined}
        className="max-md:contents md:flex md:grow md:basis-0 md:gap-3 lg:gap-4"
      >
        <div
          ref={swiped}
          data-swipe-days
          className="max-md:contents md:flex md:min-w-0 md:flex-1 md:flex-col"
        >
          {view === "month" ? (
            <>
              {hint("month")}
              <MonthView
                days={monthDays}
                date={date}
                today={current}
                onOpen={open}
                onNew={editing.openNew}
                loading={missing}
              />
              <PhoneMonth
                days={monthDays}
                date={date}
                today={current}
                steps={steps}
                loading={missing}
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
              <div className="absolute inset-0 mb-3 overflow-y-auto overscroll-contain rounded-panel bg-control-soft p-3 pb-[calc(0.75rem+var(--message-space))]">
                <Unplanned
                  {...snapshot.unplanned}
                  onPlan={(task) => plan(task, planDay)}
                  onClose={closeList}
                  fixed={view === "month"}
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
    </InCalendar>
  );
}

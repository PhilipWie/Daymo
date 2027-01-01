"use client";

// The start page: quick add, the running session and one list of what is to do
// today, and from `md` up the day as a schedule beside it.
import { Settings } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef } from "react";

import { PageHeader } from "@/components/page-header";
import { useCalendarContext } from "@/features/calendar/calendar-provider";
import type { CalendarSnapshot, EventView } from "@/features/calendar/types";
import { useCalendar } from "@/features/calendar/use-calendar";
import { useFollowToday } from "@/features/calendar/use-follow-today";
import type { FocusSnapshot } from "@/features/focus/state";
import { usePlanning } from "@/features/planning/planning-provider";
import { searchPath } from "@/features/search/types";
import { listOf } from "@/features/tasks/state";
import { useTaskState, useTasks } from "@/features/tasks/tasks-provider";
import { todayList, type Snapshot } from "@/features/tasks/types";
import { isKnownTimeZone, today as todayIn } from "@/lib/due-date";
import { formatNumber, formatPlainDate } from "@/lib/format";
import { knownZone } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { DayPlan } from "./day-plan";
import { listDone, listEntries, postponementOf, todayRows } from "./model";
import { TodayList } from "./today-list";

type Props = {
  /** As the server rendered the page. */
  tasks: Snapshot;
  /** Of today alone. */
  calendar: CalendarSnapshot;
  focus: FocusSnapshot;
  /** The server's time, for the first render. */
  now: number;
};

export function TodayView({ tasks, calendar: rendered, focus, now: serverNow }: Props) {
  const t = useTranslations("Today");
  const shell = useTranslations("Shell");
  const text = useTranslations("Tasks");
  const locale = useLocale();
  const now = useNow(serverNow);
  const state = useTaskState(tasks, todayList);
  const calendar = useCalendar(rendered, todayIn(now, rendered.timeZone));
  const { events, timeZone } = calendar;
  const day = todayIn(now, timeZone);
  // If the browser does not know the zone that the server does, their days can
  // differ for hours, and asking again would not help.
  const sameZone = knownZone(rendered.timeZone) === rendered.timeZone;
  const behind = sameZone && rendered.from !== day;

  // The calendar reads again by itself. The tasks do on arriving, when the page
  // comes to the front, and on a new day.
  const { reload, postpone } = useTasks();
  const again = useEffectEvent(() => void reload());
  useFollowToday(sameZone, rendered.from, day, () => void reload());
  useEffect(() => again(), [day]);
  useEffect(() => {
    const woken = () => {
      if (document.visibilityState === "visible") again();
    };
    window.addEventListener("focus", woken);
    document.addEventListener("visibilitychange", woken);
    return () => {
      window.removeEventListener("focus", woken);
      document.removeEventListener("visibilitychange", woken);
    };
  }, []);

  const planning = usePlanning();
  const { events: editing } = useCalendarContext();
  const open = (event: EventView) => {
    if (event.block) return planning.openBlock(event.block, timeZone, true);
    editing.openEvent(event, calendar.series[event.id]);
  };

  const blocks = events.flatMap((event) => event.block ?? []);
  const list = listOf(state, todayList);
  const rows = todayRows(list, blocks, { now, timeZone });
  const entries = listEntries(rows.open, events, { now, timeZone });
  // The dialog of a task outlives this render, so "tomorrow" in it looks again.
  // The list has subtasks that have no row of their own elsewhere.
  const all = [...rows.open, ...entries.flatMap((entry) => (entry.kind === "task" ? entry.row : []))];
  const latest = useRef({ rows: all, now, day, postpone });
  useEffect(() => {
    latest.current = { rows: all, now, day, postpone };
  });
  // Nothing, if there is no row to move anymore.
  const tomorrow = (id: string) => {
    const { rows, now, day, postpone } = latest.current;
    const entry = rows.find(({ task }) => task.id === id);
    return entry && (() => postpone(entry.task, postponementOf(entry, now, day)));
  };
  const date = formatPlainDate(day, {
    locale,
    options: { weekday: "long", day: "numeric", month: "long" },
  });
  const limit = list.more && (
    <p className="mt-3 text-sm text-muted">
      {text("openLimit", { count: formatNumber(list.open.length, { locale }) })}{" "}
      <Link href={searchPath} className="font-semibold underline">
        {text("openLimitSearch")}
      </Link>
    </p>
  );

  return (
    <div
      data-wide
      className="lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:items-start lg:gap-8"
    >
      <div className="min-w-0">
        <PageHeader
          subtitle={<p>{date}</p>}
          actions={
            <Link
              href="/settings"
              aria-label={shell("settings")}
              className="inline-flex size-12 shrink-0 items-center justify-center rounded-control bg-control-soft text-text-strong hover:brightness-95 md:hidden"
            >
              <Settings aria-hidden="true" className="size-5" />
            </Link>
          }
        >
          {t("title")}
        </PageHeader>
        {!isKnownTimeZone(tasks.meta.timeZone) && (
          <p className="mb-4">{text("unknownZone", { zone: tasks.meta.timeZone })}</p>
        )}
        <TodayList
          entries={entries}
          done={listDone(rows, events, { now, timeZone })}
          state={state}
          focus={focus}
          now={now}
          timeZone={timeZone}
          loading={behind}
          limit={limit}
          onOpenEvent={open}
          tomorrow={tomorrow}
        />
      </div>
      {/* Beside the list it stays in view, if the window is high enough. */}
      <DayPlan
        calendar={calendar}
        day={day}
        now={now}
        loading={behind}
        onOpen={open}
        className="h-112 max-md:hidden md:mt-6 lg:top-9 lg:mt-0 lg:h-[calc(100dvh-4.75rem)] lg:min-h-112 lg:[@media(min-height:36rem)]:sticky"
      />
    </div>
  );
}

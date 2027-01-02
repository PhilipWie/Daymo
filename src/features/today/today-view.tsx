"use client";

// The start page: quick add, the running session and one list of what is to do
// today, and from `md` up the day as a schedule beside it.
import { Settings } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef } from "react";

import { PageHeader } from "@/components/page-header";
import { Chat } from "@/features/assistant/chat";
import { useOpenEntry } from "@/features/calendar/entry-actions";
import { entryOf, type CalendarSnapshot } from "@/features/calendar/types";
import { useCalendar } from "@/features/calendar/use-calendar";
import { useFollowToday } from "@/features/calendar/use-follow-today";
import type { FocusSnapshot } from "@/features/focus/state";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { searchPath } from "@/features/search/types";
import { listOf } from "@/features/tasks/state";
import { rowId } from "@/features/tasks/dates";
import { useTaskState, useTasks } from "@/features/tasks/tasks-provider";
import { todayList, type Snapshot } from "@/features/tasks/types";
import { isKnownTimeZone, today as todayIn } from "@/lib/due-date";
import { formatNumber, formatPlainDate } from "@/lib/format";
import { addDays } from "@/lib/recurrence/dates";
import { knownZone } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { ChatStatus } from "./chat-status";
import { DayPlan } from "./day-plan";
import { dueOf, todayRows } from "./model";
import { TodayList } from "./today-list";

type Props = {
  /** As the server rendered the page. */
  tasks: Snapshot;
  /** Of today alone. */
  calendar: CalendarSnapshot;
  focus: FocusSnapshot;
  /** The server's time, for the first render. */
  now: number;
  /** The assistant can be asked, so the page is its chat. */
  chat?: boolean;
};

export function TodayView({ tasks, calendar: rendered, focus, now: serverNow, chat }: Props) {
  const t = useTranslations("Today");
  const shell = useTranslations("Shell");
  const text = useTranslations("Tasks");
  const locale = useLocale();
  const now = useNow(serverNow);
  const state = useTaskState(tasks, todayList, { onReturn: true });
  const calendar = useCalendar(rendered, todayIn(now, rendered.timeZone));
  const { timeZone } = calendar;
  const events = calendar.tasks.map((task) => entryOf(task, timeZone));
  const day = todayIn(now, timeZone);
  // If the browser does not know the zone that the server does, their days can
  // differ for hours, and asking again would not help.
  const sameZone = knownZone(rendered.timeZone) === rendered.timeZone;
  const behind = sameZone && rendered.from !== day;

  // The calendar reads again by itself. The tasks do on arriving and on a new
  // day, and see above.
  const { reload, reschedule } = useTasks();
  const again = useEffectEvent(() => void reload());
  useFollowToday(sameZone, rendered.from, day, () => void reload());
  useEffect(() => again(), [day]);

  const open = useOpenEntry();

  const list = listOf(state, todayList);
  const rows = todayRows(list, { now, timeZone });
  // The dialog of a task outlives this render, so "tomorrow" in it looks again.
  const latest = useRef({ rows: rows.open, day, reschedule });
  useEffect(() => {
    latest.current = { rows: rows.open, day, reschedule };
  });
  // Nothing, if there is no row to move anymore.
  const tomorrow = (id: string) => {
    const { rows, day, reschedule } = latest.current;
    const entry = rows.find(({ task }) => rowId(task) === id);
    return (
      entry &&
      (() => {
        const values = { dueDate: addDays(day, 1)! };
        reschedule(entry.task, values, text("notice.postponed", { title: entry.task.title }));
      })
    );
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

  const entries = (
    <TodayList
      rows={rows}
      state={state}
      focus={focus}
      now={now}
      timeZone={timeZone}
      loading={behind}
      limit={limit}
      tomorrow={tomorrow}
      entriesOnly={chat}
    />
  );

  // With the chat there is no list, so this says what the schedule does not.
  const status = chat && (
    <ChatStatus
      overdue={rows.open.filter(({ task }) => dueOf(task, { now, timeZone }).since)}
      state={state}
      focus={focus}
      now={now}
      timeZone={timeZone}
      tomorrow={tomorrow}
    />
  );
  const plan = (
    <DayPlan
      calendar={calendar}
      events={events}
      day={day}
      now={now}
      loading={behind || !!calendar.missing}
      onOpen={open}
      className={
        chat
          ? "min-h-0 flex-1"
          : "h-112 max-md:hidden md:mt-6 lg:top-9 lg:mt-0 lg:h-[calc(100dvh-4.75rem)] lg:min-h-112 lg:[@media(min-height:36rem)]:sticky"
      }
    />
  );

  return (
    <div
      data-wide
      className="lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:items-start lg:gap-8"
    >
      {/* With the chat it is as high as the window, so that the input is at its end. */}
      <div
        className={`min-w-0 ${chat ? "-mb-4 flex min-h-[calc(100dvh-2.5rem-var(--bottom-bar-height)-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col md:-mb-6 md:min-h-[calc(100dvh-3.25rem-env(safe-area-inset-top))]" : ""}`}
      >
        <PageHeader
          subtitle={<p>{date}</p>}
          actions={
            <>
              {/* The chat has no field for quick add. */}
              {chat && <HeaderQuickAdd />}
              <Link
                href="/settings"
                aria-label={shell("settings")}
                className="inline-flex size-12 shrink-0 items-center justify-center rounded-control bg-control-soft text-text-strong hover:brightness-95 md:hidden"
              >
                <Settings aria-hidden="true" className="size-5" />
              </Link>
            </>
          }
        >
          {t("title")}
        </PageHeader>
        {!isKnownTimeZone(tasks.meta.timeZone) && (
          <p className="mb-4">{text("unknownZone", { zone: tasks.meta.timeZone })}</p>
        )}
        {chat ? (
          <Chat day={day} above={status}>
            {entries}
          </Chat>
        ) : (
          entries
        )}
      </div>
      {/* Beside the list it stays in view, if the window is high enough. */}
      {chat ? (
        // Below the list there is no room for it under a chat.
        <div className="flex flex-col gap-3 max-lg:hidden lg:top-9 lg:h-[calc(100dvh-4.75rem)] lg:min-h-112 lg:[@media(min-height:36rem)]:sticky">
          {status}
          {plan}
        </div>
      ) : (
        plan
      )}
    </div>
  );
}

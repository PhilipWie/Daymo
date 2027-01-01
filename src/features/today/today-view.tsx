"use client";

// The start page: the day as a ribbon, what is to do today, and the focus timer.
// Phones have one list instead, see `PhoneToday`. Both are rendered, as the
// server does not know the width, and CSS hides one.
import { Plus, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef } from "react";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { cardClass } from "@/components/ui/card";
import { inkClasses } from "@/components/ui/color-dot";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";
import { useCalendarContext } from "@/features/calendar/calendar-provider";
import type { CalendarSnapshot, EventView } from "@/features/calendar/types";
import { useCalendar } from "@/features/calendar/use-calendar";
import { useFollowToday } from "@/features/calendar/use-follow-today";
import type { FocusSnapshot } from "@/features/focus/state";
import { usePlanning } from "@/features/planning/planning-provider";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { searchPath } from "@/features/search/types";
import { listOf } from "@/features/tasks/state";
import { TaskRow } from "@/features/tasks/task-row";
import { useTaskState, useTasks } from "@/features/tasks/tasks-provider";
import { todayList, type Snapshot } from "@/features/tasks/types";
import { useTaskRows } from "@/features/tasks/use-task-rows";
import { isKnownTimeZone, today as todayIn } from "@/lib/due-date";
import { formatNumber, formatPlainDate, formatTime } from "@/lib/format";
import { colorName } from "@/lib/project-colors";
import { knownZone } from "@/lib/time-zone";
import { useNow } from "@/lib/use-now";

import { phoneDone, phoneEntries, postponementOf, todayRows, type TodayRow } from "./model";
import { PhoneToday } from "./phone-today";
import { Ribbon } from "./ribbon";
import { TodayFocus } from "./today-focus";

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
  const { reload, openNew, postpone } = useTasks();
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
  const entries = phoneEntries(rows.open, events, { now, timeZone });
  // The dialog of a task outlives this render, so "tomorrow" in it looks again.
  // Phones list subtasks that have no row of their own elsewhere.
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
  const { container, leave, expanded, props } = useTaskRows({
    shown: {
      open: rows.open.map(({ task }) => task),
      completed: rows.done.map(({ task }) => task),
    },
    state,
    now,
    timeZone,
    tomorrow,
  });

  const next = events
    .flatMap((event) =>
      !event.block && !event.allDay && Date.parse(event.startsAt) > now.getTime()
        ? todayIn(new Date(event.startsAt), timeZone) === day
          ? [event.startsAt]
          : []
        : [],
    )
    .sort()[0];
  const count = rows.open.length;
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

  function row(entry: TodayRow) {
    const { task, parent } = entry;
    const project = state.meta.projects.find((other) => other.id === task.projectId);
    const done = task.status === "completed";
    return (
      <TaskRow
        key={task.id}
        {...props}
        task={task}
        color={project?.color}
        expanded={expanded(task)}
        context={
          <>
            <span
              className={`font-semibold break-words ${project ? inkClasses[colorName(project.color)] : ""}`}
            >
              {project?.name ?? text("inbox")}
            </span>
            {parent && <span className="break-words">{t("partOf", { title: parent.title })}</span>}
          </>
        }
        action={
          !done &&
          !task.pending && (
            <Button
              variant="soft"
              data-postpone
              aria-label={t("tomorrowNamed", { title: task.title })}
              onClick={() => {
                leave(task, "[data-postpone]");
                postpone(task, postponementOf(entry, now, day));
              }}
            >
              {t("tomorrow")}
            </Button>
          )
        }
      />
    );
  }

  return (
    <div data-wide>
      <PageHeader
        subtitle={
          <>
            <p className="max-md:hidden">
              {next
                ? t("summaryNext", { count, time: formatTime(new Date(next), { locale, timeZone }) })
                : t("summary", { count })}
            </p>
            <p className="md:hidden">{date}</p>
          </>
        }
        actions={
          <>
            <Link
              href="/settings"
              aria-label={shell("settings")}
              className="inline-flex size-12 shrink-0 items-center justify-center rounded-control bg-control-soft text-text-strong hover:brightness-95 md:hidden"
            >
              <Settings aria-hidden="true" className="size-5" />
            </Link>
            <Button className="max-md:hidden" onClick={() => openNew(null, { dueDate: day })}>
              <Plus aria-hidden="true" className="size-5" />
              {text("add")}
            </Button>
            {/* Phones have the field below. */}
            <HeaderQuickAdd className="max-md:hidden" />
          </>
        }
      >
        {/* The date is the title from `md` up, and stands below it on phones. */}
        <span className="md:sr-only">
          {t("title")}
          <span className="max-md:hidden">: </span>
        </span>
        <span className="max-md:hidden">{date}</span>
      </PageHeader>
      {!isKnownTimeZone(tasks.meta.timeZone) && (
        <p className="mb-4">{text("unknownZone", { zone: tasks.meta.timeZone })}</p>
      )}
      <PhoneToday
        entries={entries}
        done={phoneDone(rows, events, { now, timeZone })}
        state={state}
        focus={focus}
        now={now}
        timeZone={timeZone}
        loading={behind}
        limit={limit}
        onOpenEvent={open}
        tomorrow={tomorrow}
      />
      <div className="max-md:hidden">
        <Ribbon
          events={events}
          day={day}
          timeZone={timeZone}
          now={now}
          loading={behind}
          onOpen={open}
          onNew={editing.openNew}
        />
      </div>
      <div
        ref={container}
        className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start max-md:hidden"
      >
        <section aria-labelledby="today-tasks" className="min-w-0">
          <h2
            id="today-tasks"
            data-home
            tabIndex={-1}
            className="mb-2.5 px-1 font-display text-xl font-semibold"
          >
            {t("toDo")}
          </h2>
          {rows.open.length === 0 && rows.done.length === 0 && behind ? (
            <LoadingState />
          ) : rows.open.length === 0 && rows.done.length === 0 ? (
            <EmptyState icon={Sun} title={t("emptyTitle")} description={t("emptyDescription")} />
          ) : (
            <div className={cardClass}>
              {rows.open.length > 0 && (
                <ul data-section="open" aria-label={t("openList")}>
                  {rows.open.map(row)}
                </ul>
              )}
              {rows.done.length > 0 && (
                <ul data-section="completed" aria-label={t("doneList")}>
                  {rows.done.map(row)}
                </ul>
              )}
            </div>
          )}
          {limit}
        </section>
        <TodayFocus initial={focus} />
      </div>
    </div>
  );
}

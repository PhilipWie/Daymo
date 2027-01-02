// Quick add, the running session and one list of the tasks and events of today.
import { Sun } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { EntryCheck } from "@/features/calendar/entry-check";
import { eventKey, type EventView } from "@/features/calendar/types";
import { useFocus } from "@/features/focus/focus-provider";
import { clockText, focusSeconds, type FocusSnapshot } from "@/features/focus/state";
import { useRemaining } from "@/features/focus/use-remaining";
import { InlineQuickAdd } from "@/features/quick-add/inline-quick-add";
import { CompactRow, openClass, rowClass, useShortDate } from "@/features/tasks/compact-row";
import type { State } from "@/features/tasks/types";
import { CompletedSection, useTaskRows } from "@/features/tasks/use-task-rows";
import { today } from "@/lib/due-date";
import { formatTime } from "@/lib/format";

import type { ListEntry, TodayRow } from "./model";

type Props = {
  /** Of `listEntries`. */
  entries: ListEntry[];
  done: TodayRow[];
  state: State;
  focus: FocusSnapshot;
  now: Date;
  timeZone: string;
  /** What is shown is of an earlier day. */
  loading: boolean;
  /** Says that not all open tasks are listed. */
  limit: ReactNode;
  onOpenEvent: (event: EventView) => void;
  tomorrow: (id: string) => (() => void) | undefined;
};

export function TodayList({ entries, done, state, now, timeZone, ...props }: Props) {
  const t = useTranslations("Today");
  const text = useTranslations("Tasks");
  const common = useTranslations("Common");
  const planning = useTranslations("Planning");
  const locale = useLocale();
  const { snapshot = props.focus } = useFocus(props.focus);
  const { container, props: row } = useTaskRows({
    shown: {
      // In the order of the screen, for the focus.
      open: entries.flatMap((entry) => (entry.kind === "task" ? entry.row.task : [])),
      completed: done.map(({ task }) => task),
    },
    state,
    now,
    timeZone,
    tomorrow: props.tomorrow,
  });
  const day = today(now, timeZone);
  const time = (at: number) => formatTime(new Date(at), { locale, timeZone });

  const dueText = useShortDate(day);

  const when = (at?: number, until?: number) =>
    at !== undefined ? time(at) : until !== undefined ? t("until", { time: time(until) }) : null;

  /** A task or subtask as one line, with what it is part of. */
  function taskRow({ task, parent }: TodayRow, end?: string | null, overdue?: boolean) {
    const project = state.meta.projects.find((other) => other.id === task.projectId);
    return (
      <CompactRow
        key={task.id}
        task={task}
        project={project}
        below={parent && t("partOf", { title: parent.title })}
        end={end}
        overdue={overdue}
        onToggle={row.onToggle}
        onOpen={row.onOpen}
      />
    );
  }

  function entry(item: ListEntry) {
    if (item.kind === "event") {
      const { event, at, until } = item;
      return (
        <li key={`event ${eventKey(event)}`} className={rowClass}>
          <EntryCheck event={event} className="size-11 items-center *:mt-0" />
          <button
            type="button"
            aria-disabled={event.pending || undefined}
            onClick={() => {
              if (!event.pending) props.onOpenEvent(event);
            }}
            className={`${openClass} aria-disabled:opacity-60`}
          >
            <span
              className={`min-w-0 flex-1 truncate font-medium ${event.completed ? "text-muted line-through" : ""}`}
            >
              {event.title}
            </span>
            <span className="sr-only">
              , {t("event")}
              {event.completed && `, ${planning("done")}`},{" "}
            </span>
            {when(at, until) && (
              <span className="shrink-0 text-sm text-muted tabular-nums">{when(at, until)}</span>
            )}
          </button>
        </li>
      );
    }
    const end = item.since ? dueText(item.since) : when(item.at, item.until);
    return taskRow(item.row, end, item.overdue);
  }

  const nothing = entries.length === 0 && done.length === 0;

  return (
    <div ref={container} className="flex flex-col gap-3">
      <InlineQuickAdd />
      <FocusLine initial={props.focus} />
      <section aria-label={t("agenda")} data-home tabIndex={-1}>
        {nothing && props.loading ? (
          <LoadingState />
        ) : nothing ? (
          <EmptyState icon={Sun} title={t("emptyTitle")} description={t("emptyDescription")} />
        ) : (
          <>
            {props.loading && (
              <p role="status" className="flex items-center gap-2 px-2 py-2 text-muted">
                <Spinner />
                {common("loading")}
              </p>
            )}
            {entries.length === 0 && !props.loading && (
              <p className="px-2 py-2 text-muted">{text("allDone")}</p>
            )}
            <ul data-section="open">{entries.map(entry)}</ul>
          </>
        )}
        {props.limit}
        <CompletedSection total={done.length} shown={done.length}>
          <ul data-section="completed">
            {done.map((row) => taskRow(row))}
          </ul>
        </CompletedSection>
      </section>
      <p className="px-2 text-sm text-muted">
        {t("focusTotal", { count: Math.floor(focusSeconds(snapshot.day ?? []) / 60) })}
      </p>
    </div>
  );
}

/** The running or paused session, which leads to the timer. Nothing without one. */
function FocusLine({ initial }: { initial: FocusSnapshot }) {
  const t = useTranslations("Focus");
  const { snapshot = initial, offset } = useFocus(initial);
  const { session, now } = snapshot.state;
  const remaining = useRemaining(session, offset, now);
  if (!session) return null;

  const title =
    session.kind !== "focus"
      ? t(`heading.${session.kind}`)
      : session.taskInTrash
        ? t("taskInTrash")
        : (session.title ?? t("noTask"));

  return (
    <Link
      href="/focus"
      className="flex min-h-16 items-center gap-3 rounded-card bg-accent px-5 py-3 text-on-accent"
    >
      <span className="sr-only">{t("task.toTimer")}: </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{title}</span>
        {session.status === "paused" && (
          <span className="block text-sm text-on-accent-muted">{t("paused")}</span>
        )}
      </span>{" "}
      <span className="shrink-0 font-display text-2xl font-bold tabular-nums">
        {clockText(remaining)}
      </span>
    </Link>
  );
}

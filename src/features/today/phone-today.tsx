// The Today view on phones: quick add, the running session and one list of the
// tasks and events of today.
import { Sun } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";
import { eventKey, type EventView } from "@/features/calendar/types";
import { useFocus } from "@/features/focus/focus-provider";
import { clockText, focusSeconds, type FocusSnapshot } from "@/features/focus/state";
import { useRemaining } from "@/features/focus/use-remaining";
import { InlineQuickAdd } from "@/features/quick-add/inline-quick-add";
import { CheckButton } from "@/features/tasks/check-button";
import type { State, TaskView } from "@/features/tasks/types";
import { CompletedSection, useTaskRows } from "@/features/tasks/use-task-rows";
import { today } from "@/lib/due-date";
import { formatPlainDate, formatTime, type PlainDate } from "@/lib/format";
import { addDays } from "@/lib/recurrence/dates";

import { phoneEntries, type PhoneEntry, type TodayRow } from "./model";

type Props = {
  rows: { open: TodayRow[]; done: TodayRow[] };
  events: EventView[];
  state: State;
  focus: FocusSnapshot;
  now: Date;
  timeZone: string;
  /** What is shown is of an earlier day. */
  loading: boolean;
  /** Says that not all open tasks are listed. */
  limit: ReactNode;
  onOpenEvent: (event: EventView) => void;
  tomorrow: (id: string) => void;
};

const rowClass = "flex min-h-14 items-center gap-1";
const openClass =
  "flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control px-2 text-left hover:bg-surface-hover aria-disabled:cursor-default";

export function PhoneToday({ rows, events, state, now, timeZone, ...props }: Props) {
  const t = useTranslations("Today");
  const locale = useLocale();
  const { snapshot = props.focus } = useFocus(props.focus);
  const { container, props: row } = useTaskRows({
    shown: {
      open: rows.open.map(({ task }) => task),
      completed: rows.done.map(({ task }) => task),
    },
    state,
    now,
    timeZone,
    tomorrow: props.tomorrow,
  });
  const entries = phoneEntries(rows.open, events, { now, timeZone });
  const day = today(now, timeZone);
  const time = (at: number) => formatTime(new Date(at), { locale, timeZone });

  /** "Yesterday", or the short date, with the year if it is another one. */
  function dueText(date: PlainDate) {
    if (date === addDays(day, -1)) return t("yesterday");
    const year = date.slice(0, 4) === day.slice(0, 4) ? undefined : "numeric";
    return formatPlainDate(date, { locale, options: { day: "numeric", month: "short", year } });
  }

  function checkbox(task: TaskView) {
    const project = state.meta.projects.find((other) => other.id === task.projectId);
    return (
      <CheckButton
        task={task}
        color={project?.color}
        project={project?.name}
        onToggle={row.onToggle}
      />
    );
  }

  function title(task: TaskView, end?: ReactNode) {
    const done = task.status === "completed";
    return (
      <button
        type="button"
        data-title
        aria-disabled={task.pending || undefined}
        onClick={() => {
          if (!task.pending) row.onOpen(task);
        }}
        className={openClass}
      >
        <span className={`min-w-0 flex-1 truncate font-medium ${done ? "text-muted line-through" : ""}`}>
          {task.title}
        </span>
        {end}
      </button>
    );
  }

  function entry(item: PhoneEntry) {
    if (item.kind === "event") {
      const { event, at, until } = item;
      return (
        <li key={`event ${eventKey(event)}`} className={rowClass}>
          <span aria-hidden="true" className="flex w-11 shrink-0 justify-center">
            <span className="h-7 w-1.5 rounded-chip bg-accent-ink" />
          </span>
          <button type="button" onClick={() => props.onOpenEvent(event)} className={openClass}>
            <span className="min-w-0 flex-1 truncate font-medium">{event.title}</span>
            <span className="sr-only">, {t("event")}, </span>
            {(at ?? until) !== undefined && (
              <span className="shrink-0 text-sm text-muted tabular-nums">
                {at !== undefined ? time(at) : t("until", { time: time(until!) })}
              </span>
            )}
          </button>
        </li>
      );
    }
    const { task } = item.row;
    const text = item.since ? dueText(item.since) : item.at !== undefined && time(item.at);
    return (
      <li key={task.id} data-task={task.id} className={rowClass}>
        {checkbox(task)}
        {title(
          task,
          text && (
            <>
              {item.overdue && <span className="sr-only">, {t("overdue")}: </span>}{" "}
              <span
                className={`shrink-0 text-sm tabular-nums ${item.overdue ? "font-medium text-danger-ink" : "text-muted"}`}
              >
                {text}
              </span>
            </>
          ),
        )}
      </li>
    );
  }

  const nothing = entries.length === 0 && rows.done.length === 0;

  return (
    <div ref={container} data-phone className="flex flex-col gap-3 md:hidden">
      <InlineQuickAdd forToday />
      <FocusLine initial={props.focus} />
      <section aria-label={t("agenda")} data-home tabIndex={-1}>
        {nothing && props.loading ? (
          <LoadingState />
        ) : nothing ? (
          <EmptyState icon={Sun} title={t("emptyTitle")} description={t("emptyDescription")} />
        ) : (
          <ul data-section="open">{entries.map(entry)}</ul>
        )}
        {props.limit}
        <CompletedSection total={rows.done.length} shown={rows.done.length}>
          <ul data-section="completed">
            {rows.done.map(({ task }) => (
              <li key={task.id} data-task={task.id} className={rowClass}>
                {checkbox(task)}
                {title(task)}
              </li>
            ))}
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

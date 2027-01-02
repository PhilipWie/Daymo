// Quick add, the running session and one list of the tasks of today.
import { Sun } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { useFocus } from "@/features/focus/focus-provider";
import { clockText, focusSeconds, type FocusSnapshot } from "@/features/focus/state";
import { useRemaining } from "@/features/focus/use-remaining";
import { InlineQuickAdd } from "@/features/quick-add/inline-quick-add";
import { CompactRow, useShortDate } from "@/features/tasks/compact-row";
import { rowId } from "@/features/tasks/dates";
import type { State } from "@/features/tasks/types";
import { CompletedSection, useTaskRows } from "@/features/tasks/use-task-rows";
import { today } from "@/lib/due-date";
import { formatTime } from "@/lib/format";

import { dueOf, type TodayRow } from "./model";

type Props = {
  /** Of `todayRows`. */
  rows: { open: TodayRow[]; done: TodayRow[] };
  state: State;
  focus: FocusSnapshot;
  now: Date;
  timeZone: string;
  /** What is shown is of an earlier day. */
  loading: boolean;
  /** Says that not all open tasks are listed. */
  limit: ReactNode;
  tomorrow: (id: string) => (() => void) | undefined;
  /** Without quick add and the focus time, as above the chat. */
  entriesOnly?: boolean;
};

export function TodayList({ rows, state, now, timeZone, ...props }: Props) {
  const t = useTranslations("Today");
  const text = useTranslations("Tasks");
  const common = useTranslations("Common");
  const locale = useLocale();
  const { snapshot = props.focus } = useFocus(props.focus);
  const { container, props: row } = useTaskRows({
    shown: {
      // In the order of the screen, for the focus.
      open: rows.open.map(({ task }) => task),
      completed: rows.done.map(({ task }) => task),
    },
    state,
    now,
    timeZone,
    tomorrow: props.tomorrow,
  });
  const day = today(now, timeZone);
  const time = (at: number) => formatTime(new Date(at), { locale, timeZone });

  const dueText = useShortDate(day);

  /** A task or subtask as one line, with what it is part of. */
  function taskRow({ task, parent }: TodayRow) {
    const project = state.meta.projects.find((other) => other.id === task.projectId);
    const { since, at, overdue } = dueOf(task, { now, timeZone });
    const done = task.status === "completed";
    return (
      <CompactRow
        key={rowId(task)}
        task={task}
        project={project}
        below={parent && t("partOf", { title: parent.title })}
        end={done ? null : since ? dueText(since) : at !== undefined ? time(at) : null}
        overdue={!done && overdue}
        onToggle={row.onToggle}
        onOpen={row.onOpen}
      />
    );
  }

  const nothing = rows.open.length === 0 && rows.done.length === 0;

  return (
    <div ref={container} className="flex flex-col gap-3">
      {!props.entriesOnly && <InlineQuickAdd />}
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
            {rows.open.length === 0 && !props.loading && (
              <p className="px-2 py-2 text-muted">{text("allDone")}</p>
            )}
            <ul data-section="open">{rows.open.map(taskRow)}</ul>
          </>
        )}
        {props.limit}
        <CompletedSection total={rows.done.length} shown={rows.done.length}>
          <ul data-section="completed">
            {rows.done.map(taskRow)}
          </ul>
        </CompletedSection>
      </section>
      {!props.entriesOnly && (
        <p className="px-2 text-sm text-muted">
          {t("focusTotal", { count: Math.floor(focusSeconds(snapshot.day ?? []) / 60) })}
        </p>
      )}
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

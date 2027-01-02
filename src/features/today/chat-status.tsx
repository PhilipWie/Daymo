// With the chat, Today has no list. One calm line says what the schedule does
// not: what is overdue, the running session and the focus time. Nothing, if
// there is nothing to say.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useFocus } from "@/features/focus/focus-provider";
import { clockText, focusSeconds, type FocusSnapshot } from "@/features/focus/state";
import { useRemaining } from "@/features/focus/use-remaining";
import { CompactRow, useShortDate } from "@/features/tasks/compact-row";
import { rowId } from "@/features/tasks/dates";
import type { State } from "@/features/tasks/types";
import { useTaskRows } from "@/features/tasks/use-task-rows";
import { today } from "@/lib/due-date";

import { dueOf, type TodayRow } from "./model";

type Props = {
  /** Those of earlier days, which the schedule does not show. */
  overdue: TodayRow[];
  state: State;
  focus: FocusSnapshot;
  now: Date;
  timeZone: string;
  tomorrow: (id: string) => (() => void) | undefined;
};

export function ChatStatus({ overdue, state, now, timeZone, ...props }: Props) {
  const t = useTranslations("Today");
  const timer = useTranslations("Focus");
  const { snapshot = props.focus, offset, act } = useFocus(props.focus);
  const { session } = snapshot.state;
  const remaining = useRemaining(session, offset, snapshot.state.now);
  const minutes = Math.floor(focusSeconds(snapshot.day ?? []) / 60);
  const [open, setOpen] = useState(false);
  const { container, props: row } = useTaskRows({
    shown: { open: overdue.map(({ task }) => task), completed: [] },
    state,
    now,
    timeZone,
    tomorrow: props.tomorrow,
  });
  const dueText = useShortDate(today(now, timeZone));

  if (overdue.length === 0 && !session && minutes === 0) return null;

  const title =
    session &&
    (session.kind !== "focus"
      ? timer(`heading.${session.kind}`)
      : session.taskInTrash
        ? timer("taskInTrash")
        : (session.title ?? timer("noTask")));

  return (
    <section ref={container} aria-label={t("chatStatus")} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {overdue.length > 0 && (
          <Button
            variant="quiet"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="px-2! text-danger-ink!"
          >
            {t("overdueCount", { count: overdue.length })}
          </Button>
        )}
        {session && (
          <div className="flex min-w-0 items-center gap-2">
            <Link href="/focus" className="flex min-h-11 min-w-0 items-center gap-2 px-2">
              <span className="sr-only">{timer("task.toTimer")}: </span>
              <span className="truncate font-medium">{title}</span>{" "}
              <span className="shrink-0 tabular-nums">{clockText(remaining)}</span>
            </Link>
            <Button
              variant="soft"
              onClick={() =>
                void act({ type: "finish", id: session.id, version: session.version }, title!)
              }
              className="shrink-0"
            >
              {timer("finish")}
            </Button>
          </div>
        )}
        {minutes > 0 && (
          <p className="px-2 text-sm text-muted">{t("focusMinutes", { count: minutes })}</p>
        )}
      </div>
      {open && overdue.length > 0 && (
        <ul data-section="open" className="max-h-64 overflow-y-auto">
          {overdue.map(({ task }) => (
            <CompactRow
              key={rowId(task)}
              task={task}
              project={state.meta.projects.find((project) => project.id === task.projectId)}
              end={dueText(dueOf(task, { now, timeZone }).since!)}
              overdue
              onToggle={row.onToggle}
              onOpen={row.onOpen}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

import { CalendarClock, Circle, CircleAlert, CircleCheck, Flag } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { isOverdue } from "@/lib/due-date";
import { formatPlainDate, formatPlainTime } from "@/lib/format";

import type { TaskView } from "./types";

type TaskRowProps = {
  task: TaskView;
  now: Date;
  timeZone: string;
  onToggle: (task: TaskView) => void;
  onOpen: (task: TaskView) => void;
};

export function TaskRow({ task, now, timeZone, onToggle, onOpen }: TaskRowProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const detailsId = useId();
  const done = task.status === "completed";
  const overdue = !done && isOverdue(task, now, timeZone);
  const date = task.dueDate && formatPlainDate(task.dueDate, { locale });
  const hasDetails = task.priority !== "none" || date;

  return (
    <li data-task={task.id} className="flex items-start gap-1 border-b border-border py-1">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={t("done", { title: task.title })}
        aria-disabled={task.pending || undefined}
        onClick={() => {
          if (!task.pending) onToggle(task);
        }}
        className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent-soft aria-disabled:cursor-default aria-disabled:opacity-60"
      >
        {done ? (
          <CircleCheck aria-hidden="true" className="size-6 text-accent" />
        ) : (
          <Circle aria-hidden="true" className="size-6 text-muted" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          data-title
          aria-describedby={hasDetails ? detailsId : undefined}
          aria-disabled={task.pending || undefined}
          onClick={() => {
            if (!task.pending) onOpen(task);
          }}
          className={`min-h-11 w-full cursor-pointer rounded-md px-2 py-2 text-left break-words hover:bg-accent-soft aria-disabled:cursor-default ${done ? "text-muted line-through" : ""}`}
        >
          {task.title}
        </button>
        {hasDetails && (
          <p id={detailsId} className="flex flex-wrap gap-x-4 gap-y-1 px-2 pb-1 text-sm text-muted">
            {task.priority !== "none" && (
              <span className="inline-flex items-center gap-1">
                <Flag aria-hidden="true" className="size-4" />
                {t(`priorityLabel.${task.priority}`)}
              </span>
            )}
            {date && (
              <span
                className={`inline-flex items-center gap-1 ${overdue ? "font-medium text-danger" : ""}`}
              >
                {overdue ? (
                  <CircleAlert aria-hidden="true" className="size-4" />
                ) : (
                  <CalendarClock aria-hidden="true" className="size-4" />
                )}
                <time dateTime={task.dueDate + (task.dueTime ? `T${task.dueTime}` : "")}>
                  {task.dueTime
                    ? t(overdue ? "overdueAt" : "dueAt", {
                        date,
                        time: formatPlainTime(task.dueTime, { locale }),
                      })
                    : t(overdue ? "overdueOn" : "dueOn", { date })}
                </time>
              </span>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

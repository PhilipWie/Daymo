import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Flag,
  ListPlus,
  Repeat,
  Tag,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { isOverdue } from "@/lib/due-date";
import { formatNumber, formatPlainDate, formatPlainTime } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";

import { CheckButton } from "./check-button";
import { tagLabel } from "./draft";
import { OrderMenu } from "./order-menu";
import { progressOf, sortItemClass, Subtasks } from "./subtasks";
import type { TagView, TaskView } from "./types";

type TaskRowProps = {
  task: TaskView;
  now: Date;
  timeZone: string;
  tags: TagView[];
  /** The IDs of the open tasks in their order, for a task that can be moved. */
  order?: string[];
  expanded: boolean;
  onExpand: (task: TaskView, expanded: boolean, focusAdd?: boolean) => void;
  onMove: (task: TaskView, after: string | null) => void;
  onToggle: (task: TaskView) => void;
  onToggleSubtask: (task: TaskView, subtask: TaskView) => void;
  onOpen: (task: TaskView) => void;
  announce: (text: string) => void;
  /** Where the task is, for a list of tasks from many places. Without its handle then. */
  context?: ReactNode;
  /** Said below the task. */
  note?: ReactNode;
  /** The ID of a text that describes the task, for its button. */
  describedBy?: string;
};

export function TaskRow({
  task,
  now,
  timeZone,
  tags,
  order,
  expanded,
  onExpand,
  onMove,
  onToggle,
  onToggleSubtask,
  onOpen,
  announce,
  context,
  note,
  describedBy,
}: TaskRowProps) {
  const t = useTranslations("Tasks");
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  const detailsId = useId();
  const done = task.status === "completed";
  const overdue = !done && isOverdue(task, now, timeZone);
  const date = task.dueDate && formatPlainDate(task.dueDate, { locale });
  const names = task.tags.flatMap((key) => tagLabel(key, tags) ?? []).sort((a, b) =>
    a.localeCompare(b, locale),
  );
  const progress = progressOf(task);
  const rule = task.recurrenceRule;
  const parts = rule ? describeRule(rule, task.recurrenceStart) : null;
  const hasDetails = task.priority !== "none" || date || rule || names.length > 0 || !!context;

  return (
    <li
      data-task={task.id}
      data-sort-id={order ? task.id : undefined}
      className={`border-b border-border py-1 ${sortItemClass}`}
    >
      <div className="flex items-start gap-1">
        {order ? (
          <OrderMenu
            id={task.id}
            title={task.title}
            ids={order}
            announce={announce}
            onMove={(after) => onMove(task, after)}
            actions={
              task.pending
                ? []
                : [
                    {
                      label: t("addSubtask"),
                      icon: <ListPlus aria-hidden="true" className="size-5" />,
                      run: () => onExpand(task, true, true),
                    },
                  ]
            }
          />
        ) : (
          !context && <span className="w-11 shrink-0" />
        )}
        <CheckButton task={task} onToggle={onToggle} />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            data-title
            aria-describedby={
              [describedBy, hasDetails && detailsId].filter(Boolean).join(" ") || undefined
            }
            aria-disabled={task.pending || undefined}
            onClick={() => {
              if (!task.pending) onOpen(task);
            }}
            className={`min-h-11 w-full cursor-pointer rounded-control px-2 py-2 text-left break-words hover:bg-surface-hover aria-disabled:cursor-default ${done ? "text-muted line-through" : ""}`}
          >
            {task.title}
          </button>
          {hasDetails && (
            <p id={detailsId} className="flex flex-wrap gap-x-4 gap-y-1 px-2 pb-1 text-sm text-muted">
              {context}
              {task.priority !== "none" && (
                <span className="inline-flex items-center gap-1">
                  <Flag aria-hidden="true" className="size-4" />
                  {t(`priorityLabel.${task.priority}`)}
                </span>
              )}
              {date && (
                <span
                  className={`inline-flex items-center gap-1 ${overdue ? "font-medium text-danger-ink" : ""}`}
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
              {rule && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Repeat aria-hidden="true" className="size-4 shrink-0" />
                  <span className="sr-only">{t("repeatPrefix")}</span>
                  <span className="min-w-0 break-words">
                    {parts ? recurrenceText(parts, words, locale) : t("repeat.other")}
                  </span>
                </span>
              )}
              {names.map((name) => (
                <span key={name} className="inline-flex min-w-0 items-center gap-1">
                  <Tag aria-hidden="true" className="size-4 shrink-0" />
                  <span className="sr-only">{t("tagPrefix")}</span>
                  <span className="min-w-0 break-words">{name}</span>
                </span>
              ))}
            </p>
          )}
          {progress.total > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => onExpand(task, !expanded)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-control px-2 text-sm text-muted hover:bg-surface-hover"
            >
              {expanded ? (
                <ChevronDown aria-hidden="true" className="size-4" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-4" />
              )}
              {t("progress", {
                done: formatNumber(progress.done, { locale }),
                total: formatNumber(progress.total, { locale }),
              })}
            </button>
          )}
          {note}
        </div>
      </div>
      {/* Stays open once it was used, also when its last entry goes. */}
      {expanded && (
        <div className="pl-6 sm:pl-11" onFocus={() => onExpand(task, true)}>
          <Subtasks task={task} onToggle={(subtask) => onToggleSubtask(task, subtask)} />
        </div>
      )}
    </li>
  );
}

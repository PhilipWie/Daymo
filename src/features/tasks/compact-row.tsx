// A task as one line, as Today and the list of all tasks have it.
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { formatPlainDate, type PlainDate } from "@/lib/format";
import { addDays } from "@/lib/recurrence/dates";

import { CheckButton } from "./check-button";
import { rowId } from "./dates";
import type { ProjectView, TaskView } from "./types";

export const rowClass = "flex min-h-14 items-center gap-1";
/** The whole line of the chosen task. The ring tells it from the one in focus. */
export const chosenClass = "rounded-control bg-surface-active inset-ring-2 inset-ring-accent-ink";
export const openClass =
  "flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control px-2 text-left hover:bg-surface-hover aria-disabled:cursor-default";

/** "Yesterday", or the short date, with the year if it is another one than of `day`. */
export function useShortDate(day: PlainDate) {
  const t = useTranslations("Today");
  const locale = useLocale();
  return (date: PlainDate) => {
    if (date === addDays(day, -1)) return t("yesterday");
    const year = date.slice(0, 4) === day.slice(0, 4) ? undefined : "numeric";
    return formatPlainDate(date, { locale, options: { day: "numeric", month: "short", year } });
  };
}

type CompactRowProps = {
  task: TaskView;
  /** Gives the check box its colour, and says its name to screen readers. */
  project?: ProjectView;
  /** A second line below the title. */
  below?: ReactNode;
  /** The date or time at the end of the line. */
  end?: string | null;
  overdue?: boolean;
  /** The panel beside the list shows it. */
  chosen?: boolean;
  onToggle: (task: TaskView) => void;
  onOpen: (task: TaskView) => void;
};

export function CompactRow(props: CompactRowProps) {
  const { task, project, below, end, overdue, chosen, onToggle, onOpen } = props;
  const t = useTranslations("Today");
  const done = task.status === "completed";

  return (
    <li data-task={rowId(task)} className={`${rowClass} ${chosen ? chosenClass : ""}`}>
      <CheckButton task={task} color={project?.color} project={project?.name} onToggle={onToggle} />
      <button
        type="button"
        data-title
        aria-current={chosen || undefined}
        aria-disabled={task.pending || undefined}
        onClick={() => {
          if (!task.pending) onOpen(task);
        }}
        className={`${openClass} aria-[current]:hover:bg-transparent`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block truncate font-medium ${done ? "text-muted line-through" : ""}`}>
            {task.title}
          </span>
          {below && (
            <>
              {" "}
              <span className="block truncate text-sm text-muted">{below}</span>
            </>
          )}
        </span>
        {end && (
          <>
            {overdue && <span className="sr-only">, {t("overdue")}: </span>}{" "}
            <span
              className={`shrink-0 text-sm tabular-nums ${overdue ? "font-medium text-danger-ink" : "text-muted"}`}
            >
              {end}
            </span>
          </>
        )}
      </button>
    </li>
  );
}

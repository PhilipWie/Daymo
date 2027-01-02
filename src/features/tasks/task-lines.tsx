// The list of all tasks: one line for each task, without cards.
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { isOverdue, today } from "@/lib/due-date";
import { formatPlainTime } from "@/lib/format";

import { CompactRow, useShortDate } from "./compact-row";
import type { groupTasks } from "./groups";
import { useTasks } from "./tasks-provider";
import type { State, TaskView } from "./types";
import { CompletedSection, useTaskRows } from "./use-task-rows";

type Group = ReturnType<typeof groupTasks>[number];

type TaskLinesProps = {
  /** The groups that are shown. */
  groups: Group[];
  completed: TaskView[];
  completedTotal: number;
  state: State;
  now: Date;
  timeZone: string;
  heading: (id: string, group: Group) => ReactNode;
  /** Says that not all open tasks are listed. */
  limit: ReactNode;
};

export function TaskLines({ groups, completed, state, now, timeZone, ...props }: TaskLinesProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const {
    container,
    chosen,
    props: rows,
  } = useTaskRows({
    shown: { open: groups.flatMap(({ tasks }) => tasks), completed },
    state,
    now,
    timeZone,
  });
  const { subtasks } = useTasks();
  const day = today(now, timeZone);
  const shortDate = useShortDate(day);

  /** The time for today, else the date. Nothing without one, or for today without a time. */
  function endOf({ dueDate, dueTime }: TaskView) {
    if (!dueDate) return null;
    if (dueDate === day) return dueTime ? formatPlainTime(dueTime, { locale }) : null;
    return shortDate(dueDate);
  }

  function row(task: TaskView) {
    const done = task.status === "completed";
    const add = subtasks.adds[task.id];
    return (
      <CompactRow
        key={task.id}
        task={task}
        project={state.meta.projects.find((project) => project.id === task.projectId)}
        // The line has no subtasks, so it says that one still waits.
        below={add && (add.text.trim() || add.failed.length > 0) ? t("subtaskWaits") : undefined}
        end={done ? null : endOf(task)}
        overdue={!done && isOverdue(task, now, timeZone)}
        chosen={chosen(task)}
        onToggle={rows.onToggle}
        onOpen={rows.onOpen}
      />
    );
  }

  return (
    <div ref={container} className="flex flex-col gap-5">
      {groups.map((group) => (
        <section key={group.group} aria-labelledby={`group-${group.group}`}>
          {props.heading(`group-${group.group}`, group)}
          <ul
            data-section="open"
            data-group={group.group}
            aria-labelledby={`group-${group.group}`}
          >
            {group.tasks.map(row)}
          </ul>
        </section>
      ))}

      {props.limit}

      <CompletedSection total={props.completedTotal} shown={completed.length}>
        <ul data-section="completed" aria-label={t("completedList")}>
          {completed.map(row)}
        </ul>
      </CompletedSection>
    </div>
  );
}

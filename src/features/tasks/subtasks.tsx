"use client";

import { CircleAlert, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useTaskFocus } from "@/features/focus/task-focus";
import { maxLength } from "@/lib/task-input";

import { CheckButton } from "./check-button";
import { focusBeside } from "@/components/focus-beside";
import { OrderMenu } from "./order-menu";
import { useTasks } from "./tasks-provider";
import type { TaskView } from "./types";

export const sortItemClass =
  "relative data-dragging:z-10 data-dragging:bg-surface data-[drop=after]:after:absolute data-[drop=after]:after:inset-x-0 data-[drop=after]:after:bottom-0 data-[drop=after]:after:border-b-2 data-[drop=after]:after:border-accent-ink data-[drop=before]:before:absolute data-[drop=before]:before:inset-x-0 data-[drop=before]:before:top-0 data-[drop=before]:before:border-t-2 data-[drop=before]:before:border-accent-ink";

/** The subtasks of a task in their order, and the field to add more. */
export function Subtasks({
  task,
  onToggle,
  color,
  fixed,
}: {
  task: TaskView;
  /** The colour of the project. */
  color?: string;
  /** For a list that moves the task when a subtask changes. */
  onToggle?: (subtask: TaskView) => void;
  /** Nothing is added, renamed, removed or sorted. With `tick` they can be ticked. */
  fixed?: { tick: boolean };
}) {
  const t = useTranslations("Tasks");
  const focusText = useTranslations("Focus.task");
  const focused = useTaskFocus()?.session?.taskId;
  const { toggle, openTask, reorder, trash, subtasks } = useTasks();
  const { announce } = useChanges();
  const id = useId();
  // The dialog shows the same subtasks as the list behind it.
  const root = useRef<HTMLDivElement>(null);
  const add = subtasks.adds[task.id];
  const ids = task.subtasks.map((subtask) => subtask.id);
  const addField = `[data-add-subtask="${task.id}"]`;

  /** Takes a subtask to the trash, which takes its row and the focus away. */
  function remove(subtask: TaskView) {
    const control = root.current?.querySelector<HTMLElement>(`[data-handle="${subtask.id}"]`);
    if (control) focusBeside(control, addField);
    trash(subtask);
  }

  /** Before an entry that could not be added goes away with its button. */
  function leave(control: HTMLElement) {
    // Without another entry, the last subtask is next to it.
    const last = ids.at(-1);
    focusBeside(control, last ? `[data-handle="${last}"]` : addField);
  }

  return (
    <div ref={root}>
      {task.subtasks.length > 0 && (
        <ul data-sort-list aria-label={t("subtaskList", { title: task.title })}>
          {task.subtasks.map((subtask) => (
            <li
              key={subtask.id}
              data-sort-id={subtask.id}
              data-subtask={subtask.id}
              className={`flex items-start gap-1 rounded-control ${focused === subtask.id ? "bg-surface-active" : ""} ${sortItemClass}`}
            >
              {!fixed && (
              <OrderMenu
                id={subtask.id}
                title={subtask.title}
                ids={ids}
                announce={announce}
                onMove={(after) => reorder(subtask, after)}
                actions={[
                  {
                    label: t("trash"),
                    icon: <Trash2 aria-hidden="true" className="size-5" />,
                    danger: true,
                    run: () => remove(subtask),
                  },
                ]}
              />
              )}
              <CheckButton
                task={fixed && !fixed.tick ? { ...subtask, pending: true } : subtask}
                color={color}
                onToggle={onToggle ?? toggle}
              />
              {fixed ? (
                <span
                  className={`flex min-h-11 min-w-0 flex-1 items-center px-2 py-2 break-words ${subtask.status === "completed" ? "text-muted line-through" : ""}`}
                >
                  <span className="min-w-0">{subtask.title}</span>
                </span>
              ) : (
              <button
                type="button"
                data-title
                aria-disabled={subtask.pending || undefined}
                onClick={() => {
                  if (!subtask.pending) openTask(subtask);
                }}
                className={`min-h-11 min-w-0 flex-1 cursor-pointer rounded-control px-2 py-2 text-left break-words hover:bg-surface-hover aria-disabled:cursor-default ${subtask.status === "completed" ? "text-muted line-through" : ""}`}
              >
                {subtask.title}
              </button>
              )}
              {focused === subtask.id && (
                <span className="flex min-h-11 shrink-0 items-center pr-2 text-sm">
                  <Pill>{focusText("activeShort")}</Pill>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {!fixed && add && add.failed.length > 0 && (
        <ul aria-label={t("failedSubtasks")} className="flex flex-col gap-2 py-2">
          {add.failed.map((failed) => (
            <li
              key={failed.id}
              data-failed={failed.id}
              className="rounded-control border border-danger-ink bg-surface p-3"
            >
              <p role="alert" className="flex gap-2">
                <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
                <span className="min-w-0 break-words">{failed.reason}</span>
              </p>
              <p className="my-2 font-medium break-words">{failed.title}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={(event) => {
                    leave(event.currentTarget);
                    subtasks.add(task, failed);
                  }}
                >
                  {t("retry")}
                </Button>
                <Button
                  variant="quiet"
                  onClick={(event) => {
                    leave(event.currentTarget);
                    subtasks.discard(task.id, failed.id);
                  }}
                >
                  {t("discard")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!fixed && !task.pending && (
        <div className="flex gap-2 py-1">
          <input
            id={id}
            data-add-subtask={task.id}
            aria-label={t("newSubtaskOf", { title: task.title })}
            placeholder={t("newSubtask")}
            autoComplete="off"
            enterKeyHint="enter"
            value={add?.text ?? ""}
            aria-invalid={add?.tooLong || undefined}
            aria-describedby={add?.tooLong ? `${id}-error` : undefined}
            onChange={(event) => subtasks.setText(task, event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              // Also not to the dialog around it.
              event.preventDefault();
              subtasks.submit(task);
            }}
            className="min-h-11 min-w-0 flex-1 rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink"
          />
          <Button
            variant="secondary"
            aria-label={t("addSubtaskTo", { title: task.title })}
            onClick={() => {
              subtasks.submit(task);
              document.querySelector<HTMLElement>(`[id="${id}"]`)?.focus();
            }}
          >
            {t("addShort")}
          </Button>
        </div>
      )}
      {!fixed && add?.tooLong && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger-ink">
          {t("error.subtaskTooLong", { max: maxLength.title })}
        </p>
      )}
    </div>
  );
}

/** "2 of 5", for the toggle and the dialog. */
export const progressOf = (task: TaskView) => ({
  done: task.subtasks.filter((subtask) => subtask.status === "completed").length,
  total: task.subtasks.length,
});

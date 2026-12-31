"use client";

import { ListTodo, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { isKnownTimeZone } from "@/lib/due-date";
import { formatNumber } from "@/lib/format";

import { OrphanSubtasks } from "./orphan-subtasks";
import { listOf } from "./state";
import { TaskRow } from "./task-row";
import { useTasks } from "./tasks-provider";
import { inbox, type ListKey, type State, type TaskView } from "./types";
import { useNow } from "./use-now";

type TaskListProps = {
  list: ListKey;
  state: State;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string; afterDialog: boolean };

const row = (section: "open" | "completed", id: string) =>
  `[data-section="${section}"] [data-task="${id}"]`;

/** Above this number, the subtasks of a task start collapsed. */
const SHOWN_SUBTASKS = 5;

export function TaskList({ list, state, timeZone, now: serverNow }: TaskListProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const now = useNow(serverNow);
  const lists = listOf(state, list);
  const { toggle, openTask, openNew, reorder, announce, subtasks } = useTasks();
  // Stays as the user left it, also when the section is empty for a moment.
  const [showCompleted, setShowCompleted] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const container = useRef<HTMLDivElement>(null);
  const focusMove = useRef<FocusMove>(null);
  const focusAdd = useRef<string>(null);

  useEffect(() => {
    const add = focusAdd.current;
    if (add) {
      focusAdd.current = null;
      container.current?.querySelector<HTMLElement>(`[data-add-subtask="${add}"]`)?.focus();
    }
    const move = focusMove.current;
    const root = container.current;
    if (!move || !root || root.querySelector(move.gone)) return;
    if (move.afterDialog && document.querySelector("dialog[open]")) return;
    focusMove.current = null;
    // Not if the user has moved on meanwhile.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.tagName !== "MAIN") return;
    root.querySelector<HTMLElement>(move.then)?.focus();
  });

  /** Where the focus goes when a task leaves its section. */
  function moveFocus(task: TaskView, control: string, otherwise: string, afterDialog = false) {
    const section = task.status;
    const tasks = lists[section];
    const index = tasks.findIndex((other) => other.id === task.id);
    const neighbour = tasks[index + 1] ?? tasks[index - 1];
    focusMove.current = {
      gone: row(section, task.id),
      then: neighbour ? `${row(section, neighbour.id)} ${control}` : otherwise,
      afterDialog,
    };
  }

  function toggleRow(task: TaskView) {
    if (document.activeElement?.closest(`[data-task="${task.id}"]`)) {
      moveFocus(
        task,
        '[role="checkbox"]',
        task.status === "open" ? "summary" : `${row("open", task.id)} [role="checkbox"]`,
      );
    }
    toggle(task);
  }

  /** Reopening a subtask takes its completed task back to the open ones. */
  function toggleSubtask(task: TaskView, subtask: TaskView) {
    if (task.status === "completed" && subtask.status === "completed") {
      focusMove.current = {
        gone: row("completed", task.id),
        then: `${row("open", task.id)} [data-subtask="${subtask.id}"] [role="checkbox"]`,
        afterDialog: false,
      };
      // It stays open over there.
      setExpanded((all) => ({ ...all, [task.id]: true }));
    }
    toggle(subtask);
  }

  function openRow(task: TaskView) {
    // In case it goes to the trash in the dialog.
    moveFocus(task, "[data-title]", "[data-add]", true);
    openTask(task);
  }

  const order = lists.open.map((task) => task.id);
  const rows = (section: "open" | "completed") => (
    <ul
      data-section={section}
      data-sort-list={section === "open" || undefined}
      aria-label={t(`${section}List`)}
    >
      {lists[section].map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          now={now}
          timeZone={timeZone}
          tags={state.meta.tags}
          order={section === "open" ? order : undefined}
          // What could not be added is not hidden.
          expanded={
            !!subtasks.adds[task.id]?.failed.length ||
            (expanded[task.id] ??
              ((task.subtasks.length > 0 && task.subtasks.length <= SHOWN_SUBTASKS) ||
                !!subtasks.adds[task.id]?.text))
          }
          onExpand={(_task, value, focus) => {
            setExpanded((all) => (all[task.id] === value ? all : { ...all, [task.id]: value }));
            if (focus) focusAdd.current = task.id;
          }}
          onMove={reorder}
          onToggle={toggleRow}
          onToggleSubtask={toggleSubtask}
          onOpen={openRow}
          announce={announce}
        />
      ))}
    </ul>
  );

  return (
    <div ref={container} className="mt-6">
      <Button
        data-add
        onClick={() => {
          focusMove.current = null;
          openNew(list === inbox ? null : list);
        }}
      >
        <Plus aria-hidden="true" className="size-5" />
        {t("add")}
      </Button>

      {!isKnownTimeZone(timeZone) && <p className="mt-4">{t("unknownZone", { zone: timeZone })}</p>}

      <OrphanSubtasks list={list} state={state} />

      {lists.open.length === 0 && lists.completedTotal === 0 ? (
        <EmptyState
          icon={ListTodo}
          title={t("emptyTitle")}
          description={t(list === inbox ? "emptyDescription" : "emptyProject")}
        />
      ) : (
        <div className="mt-4">
          {lists.open.length > 0 ? rows("open") : <p className="py-6 text-muted">{t("allDone")}</p>}
          {lists.completedTotal > 0 && (
            <details
              className="mt-6"
              open={showCompleted}
              onToggle={(event) => setShowCompleted(event.currentTarget.open)}
            >
              <summary className="min-h-11 cursor-pointer rounded-control px-2 py-2.5 font-semibold">
                {t("completed", { count: formatNumber(lists.completedTotal, { locale }) })}
              </summary>
              {rows("completed")}
              {lists.completedTotal > lists.completed.length && (
                <p className="px-2 py-3 text-sm text-muted">
                  {t("completedLimit", {
                    count: formatNumber(lists.completed.length, { locale }),
                  })}
                </p>
              )}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

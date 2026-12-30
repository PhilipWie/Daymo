"use client";

import { ListTodo, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { isKnownTimeZone } from "@/lib/due-date";
import { formatNumber } from "@/lib/format";

import { TaskRow } from "./task-row";
import { useTaskLists, useTasks } from "./tasks-provider";
import type { Snapshot, TaskView } from "./types";
import { useNow } from "./use-now";

type TaskListProps = {
  /** As the server rendered the page. */
  lists: Snapshot;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string; afterDialog: boolean };

const row = (section: "open" | "completed", id: string) =>
  `[data-section="${section}"] [data-task="${id}"]`;

export function TaskList({ lists: rendered, timeZone, now: serverNow }: TaskListProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const now = useNow(serverNow);
  const lists = useTaskLists(rendered);
  const { toggle, openTask, openNew } = useTasks();
  // Stays as the user left it, also when the section is empty for a moment.
  const [showCompleted, setShowCompleted] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const focusMove = useRef<FocusMove>(null);

  useEffect(() => {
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
    const list = lists[section];
    const index = list.findIndex((other) => other.id === task.id);
    const neighbour = list[index + 1] ?? list[index - 1];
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

  function openRow(task: TaskView) {
    // In case it goes to the trash in the dialog.
    moveFocus(task, "[data-title]", "[data-add]", true);
    openTask(task);
  }

  const rows = (section: "open" | "completed") => (
    <ul data-section={section} aria-label={t(`${section}List`)}>
      {lists[section].map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          now={now}
          timeZone={timeZone}
          onToggle={toggleRow}
          onOpen={openRow}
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
          openNew();
        }}
      >
        <Plus aria-hidden="true" className="size-5" />
        {t("add")}
      </Button>

      {!isKnownTimeZone(timeZone) && <p className="mt-4">{t("unknownZone", { zone: timeZone })}</p>}

      {lists.open.length === 0 && lists.completedTotal === 0 ? (
        <EmptyState icon={ListTodo} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <div className="mt-4">
          {lists.open.length > 0 ? rows("open") : <p className="py-6 text-muted">{t("allDone")}</p>}
          {lists.completedTotal > 0 && (
            <details
              className="mt-6"
              open={showCompleted}
              onToggle={(event) => setShowCompleted(event.currentTarget.open)}
            >
              <summary className="min-h-11 cursor-pointer rounded-md px-2 py-2.5 font-semibold">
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

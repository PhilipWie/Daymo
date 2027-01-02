"use client";

import { ListTodo, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cardClass } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { isKnownTimeZone } from "@/lib/due-date";

import { OrphanSubtasks } from "./orphan-subtasks";
import { listOf } from "./state";
import { TaskRow } from "./task-row";
import { useTasks } from "./tasks-provider";
import { inbox, type ListKey, type State } from "./types";
import { useNow } from "@/lib/use-now";
import { CompletedSection, useTaskRows } from "./use-task-rows";

type TaskListProps = {
  list: ListKey;
  state: State;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

/** The tasks of one project or of the Inbox, in their own order. */
export function TaskList({ list, state, timeZone, now: serverNow }: TaskListProps) {
  const t = useTranslations("Tasks");
  const now = useNow(serverNow);
  const lists = listOf(state, list);
  const { openNew } = useTasks();
  const rows = useTaskRows({ shown: lists, state, now, timeZone });
  const { container, stay, expanded, chosen, props } = rows;
  const color = state.meta.projects.find((project) => project.id === list)?.color;
  const order = lists.open.map((task) => task.id);
  const section = (name: "open" | "completed") => (
    <ul
      data-section={name}
      data-sort-list={name === "open" || undefined}
      aria-label={t(`${name}List`)}
      className={cardClass}
    >
      {lists[name].map((task) => (
        <TaskRow
          key={task.id}
          {...props}
          task={task}
          color={color}
          order={name === "open" ? order : undefined}
          expanded={expanded(task)}
          chosen={chosen(task)}
        />
      ))}
    </ul>
  );

  return (
    <div ref={container} className="mt-6">
      <Button
        data-add
        // Phones have the plus of the header.
        className="max-md:hidden"
        onClick={() => {
          stay();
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
          description={
            <>
              <span className="max-md:hidden">
                {t(list === inbox ? "emptyDescription" : "emptyProject")}
              </span>
              <span className="md:hidden">
                {t(list === inbox ? "emptyDescriptionPhone" : "emptyProjectPhone")}
              </span>
            </>
          }
        />
      ) : (
        <div className="md:mt-4">
          {lists.open.length > 0 ? (
            section("open")
          ) : (
            <p className="py-6 text-muted">{t("allDone")}</p>
          )}
          <CompletedSection total={lists.completedTotal} shown={lists.completed.length}>
            {section("completed")}
          </CompletedSection>
        </div>
      )}
    </div>
  );
}

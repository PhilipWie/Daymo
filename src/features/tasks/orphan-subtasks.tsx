"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { findTask } from "./state";
import { useTasks } from "./tasks-provider";
import type { ListKey, State } from "./types";

/**
 * What was typed or not added for subtasks of a task that has left this list,
 * such as one that was moved to the trash elsewhere. Nothing typed is lost.
 */
export function OrphanSubtasks({ list, state }: { list: ListKey; state: State }) {
  const t = useTranslations("Tasks");
  const { subtasks, openNew } = useTasks();
  // A list that has not arrived says nothing about its tasks.
  if (!state.lists[list]) return null;
  const orphans = Object.values(subtasks.adds)
    .filter((add) => add.list === list && !findTask(state.lists, add.parentId))
    .flatMap((add) => [
      ...add.failed.map((failed) => ({ add, id: failed.id, title: failed.title })),
      ...(add.text.trim() ? [{ add, id: undefined, title: add.text.trim() }] : []),
    ]);
  if (orphans.length === 0) return null;

  return (
    <ul aria-label={t("failedSubtasks")} className="mt-4 flex flex-col gap-2">
      {orphans.map(({ add, id, title }) => (
        <li key={id ?? add.parentId} className="rounded-md border border-danger bg-surface p-3">
          <p role="alert" className="flex gap-2">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
            <span className="min-w-0 break-words">{t("orphan", { parent: add.parentTitle })}</span>
          </p>
          <p className="my-2 font-medium break-words">{title}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                openNew(null, { title });
                if (id) subtasks.discard(add.parentId, id);
                else subtasks.clearText(add.parentId);
              }}
            >
              {t("saveAsNew")}
            </Button>
            <Button
              variant="quiet"
              onClick={() => (id ? subtasks.discard(add.parentId, id) : subtasks.clearText(add.parentId))}
            >
              {t("discard")}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

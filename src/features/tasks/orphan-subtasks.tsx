"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { focusBeside } from "@/components/focus-beside";
import { findTask } from "./state";
import { useTasks } from "./tasks-provider";
import { all, inbox, type ListKey, type State } from "./types";

/**
 * What was typed or not added for subtasks of a task that has left this list,
 * such as one that was moved to the trash elsewhere. Without `state`, the whole
 * project of the list is gone. Nothing typed is lost.
 */
export function OrphanSubtasks({ list, state }: { list: ListKey; state?: State }) {
  const t = useTranslations("Tasks");
  const { subtasks, openNew } = useTasks();
  // A list that has not arrived says nothing about its tasks.
  if (state && !state.lists[list]) return null;
  // The Inbox also takes what belongs to a project that no longer exists, whose
  // address may never be visited again.
  const belongsHere = (add: { list: ListKey; parentId: string }) => {
    if (!state) return add.list === list;
    if (add.list === list) return !findTask(state.lists, add.parentId);
    // The list of all tasks has what belongs to any project that it lists.
    if (list === all) {
      const archived = state.meta.projects.find((project) => project.id === add.list)?.archived;
      return !archived && !findTask(state.lists, add.parentId);
    }
    return (
      list === inbox &&
      add.list !== inbox &&
      !state.meta.projects.some((project) => project.id === add.list)
    );
  };
  const orphans = Object.values(subtasks.adds)
    .filter(belongsHere)
    .flatMap((add) => [
      ...add.failed.map((failed) => ({ add, id: failed.id, title: failed.title })),
      ...(add.text.trim() ? [{ add, id: undefined, title: add.text.trim() }] : []),
    ]);
  if (orphans.length === 0) return null;

  return (
    <ul aria-label={t("failedSubtasks")} className="mt-4 flex flex-col gap-2">
      {orphans.map(({ add, id, title }) => (
        <li
          key={id ?? add.parentId}
          data-failed={id}
          className="rounded-control border border-danger-ink bg-surface p-3"
        >
          <p role="alert" className="flex gap-2">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
            <span className="min-w-0 break-words">{t("orphan", { parent: add.parentTitle })}</span>
          </p>
          <p className="my-2 font-medium break-words">{title}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={(event) => {
                // Before the dialog opens, which gives the focus back on closing.
                focusBeside(event.currentTarget, "[data-add], [data-home]");
                openNew(null, { title });
                if (id) subtasks.discard(add.parentId, id);
                else subtasks.clearText(add.parentId);
              }}
            >
              {t("saveAsNew")}
            </Button>
            <Button
              variant="quiet"
              onClick={(event) => {
                focusBeside(event.currentTarget, "[data-add], [data-home]");
                if (id) subtasks.discard(add.parentId, id);
                else subtasks.clearText(add.parentId);
              }}
            >
              {t("discard")}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

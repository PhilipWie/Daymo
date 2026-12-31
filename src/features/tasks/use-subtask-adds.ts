// What is typed to add subtasks, and what could not be added. Kept in the
// provider, so that neither navigation nor a failed request loses it.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { maxLength } from "@/lib/task-input";
import type { NextOccurrence } from "@/server/services/occurrences";

import type { Outcome } from "./api";
import type { Core } from "./core";
import { listKey, type ListKey, type TaskView } from "./types";

export type FailedSubtask = { id: string; title: string; reason: string; outcome: Outcome };

export type SubtaskAdd = {
  parentId: string;
  parentTitle: string;
  /** The list in which the parent was. */
  list: ListKey;
  text: string;
  tooLong: boolean;
  failed: FailedSubtask[];
};

/** Behind a modal dialog, nothing can be seen or used. */
function isShown(id: string) {
  const scope = document.querySelector("dialog[open]") ?? document;
  return [...scope.querySelectorAll(`[data-failed="${id}"]`)].some((entry) =>
    entry.checkVisibility(),
  );
}

export function useSubtaskAdds(core: Core) {
  const t = useTranslations("Tasks");
  const [adds, setAdds] = useState<Record<string, SubtaskAdd>>({});

  // A failure that is not on screen, wherever that is, gets a message too. Its
  // entry is marked with `data-failed`, and this runs after it was rendered.
  const checked = useRef(new WeakSet<FailedSubtask>());
  useEffect(() => {
    for (const add of Object.values(adds)) {
      for (const failed of add.failed) {
        if (checked.current.has(failed)) continue;
        checked.current.add(failed);
        if (!isShown(failed.id)) core.report(failed.outcome, failed.title, undefined, failed.id);
      }
    }
  });

  function edit(parent: TaskView | SubtaskAdd, change: (add: SubtaskAdd) => Partial<SubtaskAdd>) {
    const from =
      "parentId" in parent && "list" in parent
        ? parent
        : {
            parentId: parent.id,
            parentTitle: parent.title,
            list: listKey(parent.projectId),
            text: "",
            tooLong: false,
            failed: [],
          };
    setAdds((all) => {
      const add = all[from.parentId] ?? from;
      return { ...all, [from.parentId]: { ...add, ...change(add) } };
    });
  }

  const setText = (parent: TaskView, text: string) =>
    edit(parent, () => ({ text, tooLong: false }));

  function add(parent: TaskView, { id, title }: { id: string; title: string }) {
    const without = (current: SubtaskAdd) => ({
      failed: current.failed.filter((other) => other.id !== id),
    });
    edit(parent, without);
    // A new subtask reopens a completed parent.
    const told = (next?: NextOccurrence) => next && core.reopenedSeries(parent.title, next);
    core.send({
      change: {
        type: "create",
        task: {
          ...parent,
          id,
          title,
          notes: "",
          priority: "none",
          dueDate: null,
          dueTime: null,
          recurrenceRule: null,
          recurrenceStart: null,
          tags: [],
          subtasks: [],
          parentId: parent.id,
          status: "open",
          position: Number.MAX_SAFE_INTEGER,
          createdAt: new Date().toISOString(),
          version: 1,
          pending: true,
        },
      },
      request: () => ({ type: "create", input: { id, title, parentId: parent.id } }),
      lists: [listKey(parent.projectId)],
      done: (outcome) => {
        if (outcome.status === "ok") return told(outcome.nextOccurrence);
        const gone =
          outcome.status === "not_found" ||
          (outcome.status === "invalid" && outcome.reason === "parent_not_found");
        const reason = gone ? t("notice.parentGone", { title }) : core.explain(outcome, title);
        const failed = { id, title, reason, outcome };
        edit(parent, (current) => ({ failed: [...without(current).failed, failed] }));
      },
      late: (outcome) => {
        if (outcome.status !== "ok") return;
        edit(parent, without);
        told(outcome.nextOccurrence);
      },
    });
    core.announce(t("announce.subtaskAdded", { title }));
  }

  /** Adds what is typed into the field of this task. */
  function submit(parent: TaskView) {
    const title = adds[parent.id]?.text.trim();
    if (!title) return;
    if (title.length > maxLength.title) return edit(parent, () => ({ tooLong: true }));
    edit(parent, () => ({ text: "", tooLong: false }));
    add(parent, { id: crypto.randomUUID(), title });
  }

  function update(parentId: string, change: (current: SubtaskAdd) => Partial<SubtaskAdd>) {
    setAdds((all) => {
      const current = all[parentId];
      return current ? { ...all, [parentId]: { ...current, ...change(current) } } : all;
    });
  }

  /** Removes a subtask that could not be added. */
  const discard = (parentId: string, id: string) =>
    update(parentId, ({ failed }) => ({ failed: failed.filter((other) => other.id !== id) }));
  const clearText = (parentId: string) => update(parentId, () => ({ text: "", tooLong: false }));

  return {
    adds,
    unsaved: Object.values(adds).some((one) => one.text.trim() || one.failed.length > 0),
    setText,
    add,
    submit,
    discard,
    clearText,
  };
}

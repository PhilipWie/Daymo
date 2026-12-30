"use client";

import { ListTodo, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useEffect, useOptimistic, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { formatNumber } from "@/lib/format";

import * as actions from "./actions";
import { changedValues, createInput, emptyDraft, rebase, toDraft } from "./draft";
import { applyChange, type ListChange } from "./list-changes";
import { ownVersions } from "./own-versions";
import { isUnsaved, TaskDialog, type Editor } from "./task-dialog";
import { TaskRow } from "./task-row";
import type { TaskLists, TaskResult, TaskView } from "./types";
import { useNow } from "./use-now";

/** The action failed, or no answer arrived. */
type Outcome = TaskResult | { status: "failed" };

type TaskListProps = {
  lists: TaskLists;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string };

const row = (section: "open" | "completed", id: string) =>
  `[data-section="${section}"] [data-task="${id}"]`;

export function TaskList({ lists: serverLists, timeZone, now: serverNow }: TaskListProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const now = useNow(serverNow);
  const [lists, apply] = useOptimistic(serverLists, applyChange);
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<Editor[]>([]);
  const [notice, setNotice] = useState<NotificationMessage & { tone: "info" | "error" }>();
  // Stays as the user left it, also when the section is empty for a moment.
  const [showCompleted, setShowCompleted] = useState(false);
  const [said, setSaid] = useState({ id: 0, text: "" });
  const announcement = useAnnouncement(said.text, said.id);
  const counter = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [versions] = useState(ownVersions);
  const container = useRef<HTMLDivElement>(null);
  const focusMove = useRef<FocusMove>(null);
  const editor = editors[0];
  const nextId = () => ++counter.current;

  useEffect(() => {
    const move = focusMove.current;
    const root = container.current;
    if (!move || !root || editor || root.querySelector(move.gone)) return;
    focusMove.current = null;
    root.querySelector<HTMLElement>(move.then)?.focus();
  });

  const unsaved = editors.some((open) => open.saving || isUnsaved(open));
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const announce = (text: string) => setSaid({ id: nextId(), text });
  const notify = (text: string, tone: "info" | "error" = "error") =>
    setNotice({ id: nextId(), text, tone });

  /** Updates the editor, or shows it again if it was closed while saving. */
  function put(next: Editor) {
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => (other.key === next.key ? next : other))
        : [...all, next],
    );
  }
  const remove = ({ key }: Editor) => setEditors((all) => all.filter((other) => other.key !== key));

  /**
   * Shows the change at once and sends it. Changes are sent one after the other,
   * in the order in which they were made.
   */
  function run(change: ListChange, send: () => Promise<TaskResult>, done: (o: Outcome) => void) {
    startTransition(async () => {
      apply(change);
      const sent = queue.current.then(async (): Promise<Outcome> => {
        const result = await send();
        if (result.status === "ok" && result.changed) {
          versions.record(result.task.id, result.task.version);
        }
        return result;
      });
      const outcome = sent.catch((): Outcome => ({ status: "failed" }));
      queue.current = outcome;
      const result = await outcome;
      done(result);
      // The server may have made the change, with only the answer getting lost.
      // Later, so that it does not hold up undoing the change in the list.
      if (result.status === "failed") {
        setTimeout(() => startTransition(() => actions.reloadTasks().catch(() => {})), 2000);
      }
    });
  }

  function reason(result: Outcome, title: string) {
    const key = {
      failed: "failed",
      signed_out: "signedOut",
      not_found: "gone",
      invalid: "rejected",
      conflict: "rejected",
      ok: "rejected",
    } as const;
    return t(`notice.${key[result.status]}`, { title });
  }

  /** Where the focus goes when a task leaves its section. */
  function moveFocus(task: TaskView, control: string, otherwise: string) {
    const section = task.status;
    const list = lists[section];
    const index = list.findIndex((other) => other.id === task.id);
    const neighbour = list[index + 1] ?? list[index - 1];
    focusMove.current = {
      gone: row(section, task.id),
      then: neighbour ? `${row(section, neighbour.id)} ${control}` : otherwise,
    };
  }

  function toggle(task: TaskView) {
    const completing = task.status === "open";
    const type = completing ? "complete" : "reopen";
    if (document.activeElement?.closest(`[data-task="${task.id}"]`)) {
      moveFocus(
        task,
        '[role="checkbox"]',
        completing ? "summary" : `${row("open", task.id)} [role="checkbox"]`,
      );
    }
    announce(t(completing ? "announce.completed" : "announce.reopened", { title: task.title }));
    run(
      { type, id: task.id },
      () => actions[`${type}Task`](task.id),
      (result) => {
        if (result.status === "ok") return;
        announce("");
        notify(reason(result, task.title));
      },
    );
  }

  function open(base: TaskView | null) {
    // It would move into the dialog and cover its buttons.
    setNotice(undefined);
    setEditors([
      {
        key: nextId(),
        base,
        draft: base ? toDraft(base) : emptyDraft,
        errors: {},
        saving: false,
        confirming: false,
      },
    ]);
  }

  function finish(
    sent: Editor,
    intent: "save" | "trash",
    result: Outcome,
    succeeded: () => void,
  ) {
    const title = sent.base?.title ?? sent.draft.title.trim();
    if (result.status === "ok") {
      remove(sent);
      return succeeded();
    }
    const kept = { ...sent, saving: false, confirming: false };
    if (result.status === "conflict" && sent.base) {
      const draft = rebase(toDraft(sent.base), sent.draft, toDraft(result.current));
      const conflict = { current: result.current, intent };
      return put({ ...kept, base: result.current, draft, conflict });
    }
    if (result.status !== "not_found") return put({ ...kept, failure: reason(result, title) });
    remove(sent);
    notify(reason(result, title));
  }

  function save(current: Editor) {
    const { base, draft } = current;
    const sent = { ...current, saving: true, confirming: false, failure: undefined };
    if (!base) {
      const task: TaskView = {
        ...createInput(draft),
        title: draft.title.trim(),
        id: `new-${nextId()}`,
        status: "open",
        position: Number.MAX_SAFE_INTEGER,
        version: 1,
        pending: true,
      };
      put(sent);
      run({ type: "create", task }, () => actions.createTask(createInput(draft)), (result) =>
        finish(current, "save", result, () => announce(t("announce.added", { title: task.title }))),
      );
      return;
    }
    const values = changedValues(toDraft(base), draft);
    if (Object.keys(values).length === 0) return remove(current);
    put(sent);
    run(
      { type: "update", id: base.id, values },
      () =>
        actions.updateTask(base.id, {
          ...values,
          expectedVersion: versions.latest(base.id, base.version),
        }),
      (result) =>
        finish(current, "save", result, () =>
          announce(t("announce.saved", { title: values.title ?? base.title })),
        ),
    );
  }

  function trash(current: Editor) {
    const base = current.base!;
    put({ ...current, saving: true, confirming: false, failure: undefined });
    // The task may have moved between the sections since the dialog opened.
    const task = [...lists.open, ...lists.completed].find((other) => other.id === base.id);
    if (task) moveFocus(task, "[data-title]", "[data-add]");
    run(
      { type: "trash", id: base.id },
      () =>
        actions.trashTask(base.id, { expectedVersion: versions.latest(base.id, base.version) }),
      (result) => {
        if (result.status !== "ok") focusMove.current = null;
        finish(current, "trash", result, () =>
          notify(t("notice.trashed", { title: base.title }), "info"),
        );
      },
    );
  }

  const rows = (section: "open" | "completed") => (
    <ul data-section={section} aria-label={t(`${section}List`)}>
      {lists[section].map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          now={now}
          timeZone={timeZone}
          onToggle={toggle}
          onOpen={open}
        />
      ))}
    </ul>
  );

  return (
    <div ref={container} className="mt-6">
      <Button data-add onClick={() => open(null)}>
        <Plus aria-hidden="true" className="size-5" />
        {t("add")}
      </Button>

      {lists.open.length === 0 && lists.completedTotal === 0 ? (
        <EmptyState icon={ListTodo} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <div className="mt-4">
          {lists.open.length > 0 ? (
            rows("open")
          ) : (
            <p className="py-6 text-muted">{t("allDone")}</p>
          )}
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

      <TaskDialog
        editor={editor}
        onChange={put}
        onSubmit={save}
        onTrash={trash}
        onDiscard={(closed) => {
          focusMove.current = null;
          remove(closed);
        }}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Notification
        message={notice ?? null}
        tone={notice?.tone}
        onDismiss={() => setNotice(undefined)}
      />
    </div>
  );
}

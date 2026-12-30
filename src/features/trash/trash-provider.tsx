"use client";

// Everything about the trash that must survive navigation inside the app, like
// `TasksProvider` for the tasks: restores and deletions on their way, what the
// server last sent, and the confirmation. It shares the queue and the
// notification with the tasks.
//
// A restore leaves the list at once and comes back if it did not work or if
// that is unknown. Deleting for good leaves the list only with the answer.
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { SEND_TIMEOUT, sharedQueue } from "@/features/tasks/send-queue";
import { useTasks } from "@/features/tasks/tasks-provider";
import { useBackCloses } from "@/features/tasks/use-back-closes";
import { useReload } from "@/features/tasks/use-reload";
import { isUnknown, newer } from "@/lib/request";

import { loadTrash, sendTrashChange, type Answer, type Outcome } from "./api";
import { Confirmation, type Asked, type Question } from "./confirmation";
import type { RestoreResult, TrashEntryView, TrashRequest, TrashSnapshot } from "./types";

/** `id` is the entry that a restore takes out of the list. */
type Pending = { key: number; id?: string };

type Trash = {
  /** The newest that the server sent. */
  snapshot: TrashSnapshot | null;
  /** The entries that are being restored. */
  restoring: ReadonlySet<string>;
  /** Loads the newest `pages`, until the server answers. */
  refresh: (pages: number) => void;
  restore: (entry: TrashEntryView) => void;
  ask: (asked: Asked) => void;
};

const Context = createContext<Trash | null>(null);

export function useTrash(): Trash {
  const trash = useContext(Context);
  if (!trash) throw new Error("No TrashProvider.");
  return trash;
}

const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
} as const;

type FailureStatus = keyof typeof reasons;

/** Whether the server's trash no longer holds what the question is about. */
function isGone({ entry }: Question, { entries, hasMore, total }: TrashSnapshot) {
  if (!entry) return total.projects === 0 && total.tasks === 0;
  return !hasMore && entries.every((other) => other.id !== entry.id);
}

export function TrashProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Trash");
  // For the loading that goes on after a change of the language.
  const translate = useRef(t);
  useEffect(() => {
    translate.current = t;
  }, [t]);
  const tasks = useTasks();
  const [store, setStore] = useState<{ snapshot: TrashSnapshot | null; pending: Pending[] }>({
    snapshot: null,
    pending: [],
  });
  const [question, setQuestion] = useState<Question>();
  // The same as `question`, for answers that arrive later.
  const current = useRef<Question>(undefined);
  const counter = useRef(0);
  const nextKey = () => ++counter.current;
  const pages = useRef(1);
  // The questions that an answer or the server's list has settled.
  const settled = useRef(new Set<number>());

  function show(next: Question | undefined) {
    current.current = next;
    setQuestion(next);
  }
  const isShown = (key: number) => current.current?.key === key;

  const receive = (snapshot: TrashSnapshot | undefined) =>
    setStore((s) => ({ ...s, snapshot: newer(s.snapshot, snapshot) }));

  /** Closes a question whose outcome was unknown, if the list shows that it is done. */
  function resolveFrom(snapshot: TrashSnapshot) {
    const asked = current.current;
    if (!asked?.unknown || asked.pending || !isGone(asked, snapshot)) return;
    settled.current.add(asked.key);
    show(undefined);
    const say = translate.current;
    const { entry } = asked;
    tasks.notify(
      entry ? say("notice.notInTrash", { title: entry.title }) : say("notice.isEmpty"),
      "info",
    );
  }

  const reload = useReload(async () => {
    const loaded = await loadTrash(pages.current, SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    receive(loaded);
    resolveFrom(loaded);
    return true;
  });

  const [refresh] = useState(() => (wanted: number) => {
    pages.current = wanted;
    void reload();
  });

  // Closing the tab would lose what is still on its way.
  const unsaved = store.pending.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  /** Sends the change in its turn, after those of the tasks before it. */
  function send(
    pending: Pending,
    change: TrashRequest,
    done: (outcome: Outcome) => void,
    late: (outcome: Outcome) => void,
  ) {
    setStore((s) => ({ ...s, pending: [...s.pending, pending] }));
    const loadAgain = () => {
      void reload();
      void tasks.reload();
    };
    const arrivedLate = ({ outcome, snapshot, tasks: lists }: Answer) => {
      // Their state is of the time after the change, whenever that was.
      receive(snapshot);
      if (lists) tasks.receive(lists);
      loadAgain();
      late(outcome);
    };
    void sharedQueue(
      () => sendTrashChange(change, pages.current),
      { outcome: { status: "timeout" } } as Answer,
      arrivedLate,
    ).then(({ outcome, snapshot, tasks: lists }) => {
      // In one step, so that the list never shows the state in between.
      setStore((s) => ({
        snapshot: newer(s.snapshot, snapshot),
        pending: s.pending.filter((other) => other.key !== pending.key),
      }));
      if (lists) tasks.receive(lists);
      done(outcome);
      const answered = outcome.status !== "signed_out" && !isUnknown(outcome);
      if (isUnknown(outcome) || (answered && (!snapshot || !lists))) loadAgain();
    });
  }

  /** Where a restored item is now. */
  function where(entry: TrashEntryView, result: RestoreResult & { status: "restored" }) {
    const title = entry.title;
    if (entry.kind === "project") {
      return t("restored.project", { title, count: entry.tasks });
    }
    const { projectId, parentId } = result;
    if (parentId && parentId === entry.parentId) {
      return t("restored.subtask", { title, parent: entry.parentTitle ?? "" });
    }
    const home = !projectId ? "inbox" : projectId === entry.projectId ? "project" : "elsewhere";
    const reason =
      entry.parentId && !parentId
        ? "withoutParent"
        : entry.projectId && !projectId
          ? "withoutProject"
          : "back";
    return t(`restored.${reason}`, { title, home, name: entry.projectName ?? "" });
  }

  function restore(entry: TrashEntryView) {
    const { id, kind, title, version } = entry;
    const key = nextKey();
    const about = `restore-${key}`;
    function explain(outcome: Outcome) {
      switch (outcome.status) {
        case "restored":
          return tasks.notify(where(entry, outcome), "info", about);
        case "already":
          return tasks.notify(t("notice.already", { title }), "info", about);
        case "changed":
        case "gone":
        case "rejected":
          return tasks.notify(t(`notice.${outcome.status}`, { title }), "error", about);
        default: {
          const reason = reasons[outcome.status as FailureStatus];
          tasks.notify(t(`notice.restore.${reason}`, { title }), "error", about);
        }
      }
    }
    tasks.clearNotice();
    send({ key, id }, { type: "restore", kind, id, version }, explain, explain);
  }

  function ask(asked: Asked) {
    // It would move into the dialog and cover its buttons.
    tasks.clearNotice();
    show({ ...asked, key: nextKey(), pending: false });
  }

  function confirm(asked: Question) {
    const { entry, key } = asked;
    const title = entry?.title ?? "";
    const about = `delete-${key}`;
    if (asked.pending) return;
    show({ ...asked, pending: true });

    function succeeded() {
      settled.current.add(key);
      if (isShown(key)) show(undefined);
      tasks.notify(entry ? t("notice.deleted", { title }) : t("notice.emptied"), "info", about);
    }
    function refused(status: "changed" | "not_in_trash" | "gone" | "rejected") {
      settled.current.add(key);
      if (isShown(key)) show(undefined);
      // An earlier attempt may be why the trash is different now.
      if (asked.unknown && (status === "changed" || status === "gone")) {
        return tasks.notify(t("notice.afterUnknown"), "error", about);
      }
      const keys = {
        changed: "deleteChanged",
        not_in_trash: "deleteRestored",
        gone: "deleteGone",
        rejected: "deleteRejected",
      } as const;
      tasks.notify(t(`notice.${keys[status]}`, { title }), "error", about);
    }
    function answered(outcome: Outcome) {
      if (settled.current.has(key)) return;
      switch (outcome.status) {
        case "deleted":
          return succeeded();
        case "changed":
        case "not_in_trash":
        case "gone":
        case "rejected":
          return refused(outcome.status);
      }
      const reason = reasons[outcome.status as FailureStatus];
      const failure = entry
        ? t(`notice.delete.${reason}`, { title })
        : t(`notice.empty.${reason}`);
      const unknown = asked.unknown || isUnknown(outcome);
      if (!isShown(key)) return tasks.notify(failure, "error", about);
      show({ ...asked, pending: false, failure, unknown });
    }
    function late(outcome: Outcome) {
      // Only a definite answer says more than what the user was told.
      if (outcome.status === "signed_out" || isUnknown(outcome)) return;
      tasks.unnotify(about);
      answered(outcome);
    }

    send(
      { key },
      entry
        ? { type: "delete", kind: entry.kind, id: entry.id, mark: entry.mark }
        : { type: "empty", mark: asked.mark },
      answered,
      late,
    );
  }

  const close = () => show(undefined);
  useBackCloses(!!question, close);

  const value: Trash = {
    snapshot: store.snapshot,
    restoring: new Set(store.pending.flatMap((pending) => pending.id ?? [])),
    refresh,
    restore,
    ask,
  };

  return (
    <Context value={value}>
      {children}
      <Confirmation question={question} onClose={close} onConfirm={confirm} />
    </Context>
  );
}

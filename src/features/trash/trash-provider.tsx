"use client";

// Everything about the trash that must survive navigation inside the app, like
// `TasksProvider` for the tasks: restores and deletions on their way, what the
// server last sent, and the confirmation. It shares the queue and the
// notification with the tasks, and survives the login the same way.
//
// A restore leaves the list at once and comes back if it did not work or if
// that is unknown. Deleting for good leaves the list only with the answer.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { SEND_TIMEOUT, sharedQueue } from "@/lib/changes/send-queue";
import { projectPath } from "@/features/tasks/lists-nav";
import { useTasks } from "@/features/tasks/tasks-provider";
import { inbox, listKey, type ListKey } from "@/features/tasks/types";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useReload } from "@/lib/changes/use-reload";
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
  const onLogin = usePathname() === "/login";
  const [store, setStore] = useState<{ snapshot: TrashSnapshot | null; pending: Pending[] }>({
    snapshot: null,
    pending: [],
  });
  const [question, setQuestion] = useState<Question>();
  // The same as `question`, for answers that arrive later.
  const current = useRef<Question>(undefined);
  const pages = useRef(1);
  // The questions that an answer or the server's list has settled.
  const settled = useRef(new Set<number>());
  // The unanswered requests by entry, to end them before the next one.
  const [requests] = useState(() => new Map<string, AbortController>());

  function show(next: Question | undefined) {
    current.current = next;
    setQuestion(next);
    if (!next) tasks.cover(false);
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
    tasks.inform(entry ? say("notice.notInTrash", { title: entry.title }) : say("notice.isEmpty"));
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
    /** The task lists that the change touches. */
    affected: ListKey[],
    done: (outcome: Outcome) => void,
    late: (outcome: Outcome) => void,
  ) {
    setStore((s) => ({ ...s, pending: [...s.pending, pending] }));
    const entry = change.type === "empty" ? "" : change.id;
    const request = async () => {
      // An earlier change that got no answer must not arrive after this one.
      // Emptying the trash concerns every entry.
      for (const [other, controller] of requests) {
        if (!entry || !other || other === entry) controller.abort();
      }
      const controller = new AbortController();
      requests.set(entry, controller);
      const answer = await sendTrashChange(
        change,
        pages.current,
        tasks.lists(affected),
        controller.signal,
      );
      if (requests.get(entry) === controller) requests.delete(entry);
      return answer;
    };
    const loadAgain = () => {
      void reload();
      void tasks.reload(affected);
    };
    const arrivedLate = ({ outcome, snapshot, tasks: lists }: Answer) => {
      // Their state is of the time after the change, whenever that was.
      receive(snapshot);
      if (lists) tasks.receive(lists);
      loadAgain();
      late(outcome);
    };
    void sharedQueue(
      request,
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

  /** For an error about an entry, or about emptying the trash. */
  const reportFor = (id: string, about: number, text: string, outcome?: Outcome) =>
    tasks.report(text, about, id, outcome?.status === "signed_out");

  function restore(entry: TrashEntryView) {
    const { id, kind, title, version } = entry;
    const key = tasks.stamp();
    // Where it was. The server adds where it is now, if that is elsewhere.
    const home = kind === "project" ? id : listKey(entry.projectId);
    function explain(outcome: Outcome) {
      switch (outcome.status) {
        case "restored":
          tasks.settle(id, key);
          return tasks.inform(where(entry, outcome), {
            href:
              entry.kind === "project"
                ? projectPath(id)
                : outcome.projectId
                  ? projectPath(outcome.projectId)
                  : "/tasks",
            text: t("show"),
            here: true,
          });
        case "already":
          tasks.settle(id, key);
          return tasks.inform(t("notice.already", { title }));
        case "changed":
        case "gone":
        case "rejected":
          return reportFor(id, key, t(`notice.${outcome.status}`, { title }));
        default: {
          const reason = reasons[outcome.status as FailureStatus];
          const text = t(`notice.restore.${reason}`, { title });
          reportFor(id, key, text, outcome);
        }
      }
    }
    function late(outcome: Outcome) {
      // Only a definite answer says more than what the user was told.
      if (outcome.status === "signed_out" || isUnknown(outcome)) return;
      tasks.withdraw(key);
      explain(outcome);
    }
    send({ key, id }, { type: "restore", kind, id, version }, [home], explain, late);
  }

  function ask(asked: Asked) {
    tasks.cover(true);
    show({ ...asked, key: tasks.stamp(), pending: false });
  }

  function confirm(asked: Question) {
    const { entry, key } = asked;
    const title = entry?.title ?? "";
    // Emptying the trash has no entry of its own.
    const id = entry?.id ?? "trash";
    if (asked.pending) return;
    // One for each attempt, so that a later one settles the earlier ones.
    const about = tasks.stamp();
    show({ ...asked, pending: true });

    // These close the dialog of this question only, never one that was opened since.
    function succeeded() {
      settled.current.add(key);
      if (isShown(key)) show(undefined);
      for (const each of entry ? [id] : [id, ...asked.ids]) tasks.settle(each, about);
      tasks.inform(entry ? t("notice.deleted", { title }) : t("notice.emptied"));
    }
    function refused(status: "changed" | "not_in_trash" | "gone" | "rejected") {
      settled.current.add(key);
      if (isShown(key)) show(undefined);
      // An earlier attempt may be why the trash is different now.
      if (asked.unknown && (status === "changed" || status === "gone")) {
        return reportFor(id, about, t("notice.afterUnknown"));
      }
      const keys = {
        changed: "deleteChanged",
        not_in_trash: "deleteRestored",
        gone: "deleteGone",
        rejected: "deleteRejected",
      } as const;
      reportFor(id, about, t(`notice.${keys[status]}`, { title }));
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
      const signedOut = outcome.status === "signed_out";
      const unknown = asked.unknown || isUnknown(outcome);
      if (!isShown(key)) return reportFor(id, about, failure, outcome);
      show({ ...asked, pending: false, failure, signedOut, unknown });
    }
    function late(outcome: Outcome) {
      // Only a definite answer says more than what the user was told.
      if (outcome.status === "signed_out" || isUnknown(outcome)) return;
      tasks.withdraw(about);
      answered(outcome);
    }

    send(
      { key },
      entry
        ? { type: "delete", kind: entry.kind, id: entry.id, mark: entry.mark }
        : { type: "empty", mark: asked.mark },
      [inbox],
      answered,
      late,
    );
  }

  const close = () => show(undefined);
  useBackCloses(!!question && !onLogin, close);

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
      <Confirmation question={onLogin ? undefined : question} onClose={close} onConfirm={confirm} />
    </Context>
  );
}

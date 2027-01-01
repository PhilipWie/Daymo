"use client";

// Everything about the trash that must survive navigation inside the app, like
// `TasksProvider` for the tasks: restores and deletions on their way, what the
// server last sent, and the confirmation. It shares the queue and the
// notification with the other changes, and survives the login the same way.
//
// A restore leaves the list at once and comes back if it did not work or if
// that is unknown. Deleting for good leaves the list only with the answer.
//
// Nothing is deleted that the list does not show. While a restore is unanswered,
// or its outcome unknown and the list not read since, the entry (for emptying:
// any entry) cannot be deleted, and a deletion that still waits in the queue when
// the user restores is not sent.
//
// A click deletes only what the dialog has shown. If the trash differs from
// that, the dialog says how, and the user has to accept it first. Only their own
// successful restore makes it smaller without asking.
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { formatPlainDate } from "@/lib/format";
import { restoreListeners } from "@/lib/changes/restored";
import { SEND_TIMEOUT, sharedQueue } from "@/lib/changes/send-queue";
import { inboxPath, projectPath } from "@/features/tasks/paths";
import { useTasks } from "@/features/tasks/tasks-provider";
import { inbox, listKey, type ListKey } from "@/features/tasks/types";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useUnsaved } from "@/lib/changes/unsaved";
import { useReload } from "@/lib/changes/use-reload";
import { isUnknown, newer } from "@/lib/request";

import { loadTrash, sendTrashChange, type Answer, type Outcome } from "./api";
import { Confirmation, type Asked, type Change, type Question } from "./confirmation";
import type {
  RestoreResult,
  TrashEntryView,
  TrashRequest,
  TrashRoot,
  TrashSnapshot,
} from "./types";

/** `id` and `title` are of the entry that a restore takes out of the list. */
type Pending = { key: number; id?: string; title?: string };

type Trash = {
  /** The newest that the server sent. */
  snapshot: TrashSnapshot | null;
  /** The entries that are being restored. */
  restoring: ReadonlySet<string>;
  /** For a page that was rendered with a list. */
  receive: (snapshot: TrashSnapshot) => void;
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

const isEmpty = ({ total }: TrashSnapshot) => total.projects + total.tasks + total.events === 0;

/**
 * Whether the server's trash no longer holds the entry. In a list that is only
 * loaded in part, its place in the order tells: the newest come first.
 */
function isGone(entry: TrashEntryView, { entries, hasMore }: TrashSnapshot) {
  if (entries.some((other) => other.id === entry.id)) return false;
  const last = entries.at(-1);
  if (!hasMore || !last) return true;
  const later = entry.deletedAt.localeCompare(last.deletedAt);
  return later > 0 || (later === 0 && entry.id.localeCompare(last.id) > 0);
}

export function TrashProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Trash");
  const taskText = useTranslations("Tasks");
  const locale = useLocale();
  // For the loading that goes on after a change of the language.
  const translate = useRef(t);
  useEffect(() => {
    translate.current = t;
  }, [t]);
  const tasks = useTasks();
  const changes = useChanges();
  const onLogin = usePathname() === "/login";
  const [store, setStore] = useState<{ snapshot: TrashSnapshot | null; pending: Pending[] }>({
    snapshot: null,
    pending: [],
  });
  const [question, setQuestion] = useState<Question>();
  // Restores with an unknown outcome, until the list has been read after it.
  const [doubtful, setDoubtful] = useState<{ id: string; title: string; since: number }[]>([]);
  // Orders these against the readings of the list.
  const sequence = useRef(0);
  // How many restores were asked for, and which of them was the last by entry.
  const restores = useRef({ count: 0, last: new Map<string, number>() });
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
    if (!next) changes.cover(false);
  }
  const isShown = (key: number) => current.current?.key === key;

  const [receive] = useState(() => (snapshot: TrashSnapshot | undefined) => {
    setStore((s) => {
      const next = newer(s.snapshot, snapshot);
      return next === s.snapshot ? s : { ...s, snapshot: next };
    });
  });

  /** Closes a question that the server's list has made pointless. */
  function resolveFrom(snapshot: TrashSnapshot | undefined) {
    const asked = current.current;
    if (!snapshot || !asked || asked.pending) return;
    const { entry } = asked;
    const done = entry ? !!asked.unknown && isGone(entry, snapshot) : isEmpty(snapshot);
    if (!done) return;
    settled.current.add(asked.key);
    show(undefined);
    const say = translate.current;
    changes.inform(entry ? say("notice.notInTrash", { title: entry.title }) : say("notice.isEmpty"));
  }

  const reload = useReload(async () => {
    const started = ++sequence.current;
    const loaded = await loadTrash(pages.current, SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    receive(loaded);
    setDoubtful((all) => all.filter((doubt) => doubt.since > started));
    resolveFrom(loaded);
    return true;
  });

  const [refresh] = useState(() => (wanted: number) => {
    pages.current = wanted;
    void reload();
  });

  // Another tab may have brought the session back, which ended the reading.
  const unread = doubtful.length > 0;
  useEffect(() => {
    if (!unread) return;
    const again = () => {
      if (document.visibilityState === "visible") void reload();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [unread, reload]);

  // Leaving the page would lose what is still on its way.
  useUnsaved(store.pending.length > 0);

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
    const { count } = restores.current;
    const request = async (): Promise<Answer> => {
      // The user has restored since they confirmed this.
      const { last, count: now } = restores.current;
      const overtaken = change.type === "empty" ? now > count : (last.get(entry) ?? 0) > count;
      if (change.type !== "restore" && overtaken) return { outcome: { status: "dropped" } };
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
    const restored = (outcome: Outcome, readAt?: number) => {
      if (change.type !== "restore" || (outcome.status !== "restored" && !isUnknown(outcome))) return;
      for (const listener of restoreListeners) listener(readAt);
    };
    const arrivedLate = ({ outcome, snapshot, tasks: lists }: Answer) => {
      // Their state is of the time after the change, whenever that was.
      receive(snapshot);
      if (lists) tasks.receive(lists);
      loadAgain();
      restored(outcome, snapshot?.readAt);
      late(outcome);
      resolveFrom(snapshot);
    };
    void sharedQueue(
      request,
      { outcome: { status: "timeout" } } as Answer,
      arrivedLate,
    ).then(({ outcome, snapshot, tasks: lists }) => {
      // A restore that may have happened keeps its entry from being deleted.
      if (pending.id && (isUnknown(outcome) || !snapshot) && outcome.status !== "signed_out") {
        const doubt = { id: pending.id, title: pending.title!, since: ++sequence.current };
        setDoubtful((all) => [...all, doubt]);
      }
      // In one step, so that the list never shows the state in between.
      setStore((s) => ({
        snapshot: newer(s.snapshot, snapshot),
        pending: s.pending.filter((other) => other.key !== pending.key),
      }));
      if (lists) tasks.receive(lists);
      restored(outcome, snapshot?.readAt);
      done(outcome);
      resolveFrom(snapshot);
      const answered = outcome.status !== "signed_out" && !isUnknown(outcome);
      if (isUnknown(outcome) || (answered && (!snapshot || !lists))) loadAgain();
    });
  }

  /** Where a restored item is now. */
  function where(entry: TrashEntryView, result: RestoreResult & { status: "restored" }) {
    const title = entry.title;
    if (entry.kind === "event") return t("restored.event", { title });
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

  /** What reopening the parent of a restored subtask did to its next occurrence. */
  function ofParent(entry: TrashEntryView, result: RestoreResult & { status: "restored" }) {
    const next = result.nextOccurrence;
    if (!next?.dueDate || (next.outcome !== "trashed" && next.outcome !== "kept")) return "";
    const key = next.outcome === "trashed" ? "notice.nextTaken" : "notice.nextKept";
    const date = formatPlainDate(next.dueDate, { locale });
    return taskText(key, { title: entry.parentTitle ?? "", date });
  }

  /** For an error about an entry, or about emptying the trash. */
  const reportFor = (id: string, about: number, text: string, outcome?: Outcome) =>
    changes.report(text, about, id, outcome?.status === "signed_out");

  function restore(entry: TrashEntryView) {
    const { id, kind, title, version } = entry;
    const key = changes.stamp();
    // Where it was. The server adds where it is now, if that is elsewhere.
    const home = kind === "project" ? id : listKey(entry.projectId);
    restores.current.last.set(id, ++restores.current.count);
    // A question about deleting this entry is settled by its restore.
    function closeQuestion() {
      const asked = current.current;
      if (asked?.entry?.id !== id || asked.pending) return;
      settled.current.add(asked.key);
      show(undefined);
    }
    function explain(outcome: Outcome) {
      switch (outcome.status) {
        case "restored":
          closeQuestion();
          changes.settle(id, key);
          return changes.undoable(
            [where(entry, outcome), ofParent(entry, outcome)].join(" ").trim(),
            outcome.changeId,
            title,
            // There is no page for events yet.
            entry.kind === "event"
              ? undefined
              : {
                  href:
                    entry.kind === "project"
                      ? projectPath(id)
                      : outcome.projectId
                        ? projectPath(outcome.projectId)
                        : inboxPath,
                  text: t("show"),
                  here: true,
                },
          );
        case "already":
          closeQuestion();
          changes.settle(id, key);
          return changes.inform(t("notice.already", { title }));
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
      changes.withdraw(key);
      setDoubtful((all) => all.filter((doubt) => doubt.id !== id));
      explain(outcome);
    }
    send({ key, id, title }, { type: "restore", kind, id, version }, [home], explain, late);
  }

  function ask(asked: Asked) {
    // The reading that lifts the block may have stopped, for example at a login.
    if (doubtful.length > 0) void reload();
    changes.cover(true);
    // Just restored, so not part of what is asked, even if back in the list.
    const unsettled = [...store.pending, ...doubtful].flatMap(({ id, title }) =>
      id ? { id, title: title! } : [],
    );
    const all = store.snapshot?.all ?? [];
    const covers: TrashRoot[] = asked.entry
      ? [asked.entry]
      : all.filter((root) => unsettled.every((other) => other.id !== root.id));
    const hidden = asked.entry ? [] : unsettled;
    show({ ...asked, key: changes.stamp(), covers, restoring: hidden, pending: false });
  }

  const restoring = new Set(store.pending.flatMap((pending) => pending.id ?? []));
  const blocked = question?.entry
    ? restoring.has(question.entry.id) || doubtful.some((doubt) => doubt.id === question.entry.id)
    : restoring.size > 0 || doubtful.length > 0;

  /** How what a click would delete now differs from what the question covers. */
  function changeOf({ entry, covers, restoring: left }: Question): Change | undefined {
    const all = store.snapshot?.all ?? [];
    const now = entry ? all.filter((root) => root.id === entry.id) : all;
    // Gone entirely: the server refuses to delete it.
    if (entry && now.length === 0) return;
    const shown = new Set(covers.map((root) => `${root.id}:${root.mark}`));
    const same = now.length === shown.size && now.every((r) => shown.has(`${r.id}:${r.mark}`));
    if (same) return;
    const back = left.filter((other) => now.some((root) => root.id === other.id));
    return { now, back: back.map((other) => other.title) };
  }
  const change = question && !question.pending && !blocked ? changeOf(question) : undefined;

  function accept({ now, back }: Change) {
    const asked = current.current;
    if (!asked) return;
    // What was rendered, not what the trash may hold by now.
    show({ ...asked, covers: now, restoring: [], accepted: { now, back }, failure: undefined });
  }

  function confirm(asked: Question) {
    const { entry, key } = asked;
    const title = entry?.title ?? "";
    // Emptying the trash has no entry of its own.
    const id = entry?.id ?? "trash";
    const list = store.snapshot;
    if (asked.pending || blocked || changeOf(asked) || !list) return;
    const ids = asked.covers.map((root) => root.id);
    // One for each attempt, so that a later one settles the earlier ones.
    const about = changes.stamp();
    show({ ...asked, pending: true });

    // These close the dialog of this question only, never one that was opened since.
    function succeeded() {
      settled.current.add(key);
      if (isShown(key)) show(undefined);
      for (const each of entry ? [id] : [id, ...ids]) changes.settle(each, about);
      changes.inform(entry ? t("notice.deleted", { title }) : t("notice.emptied"));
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
        case "dropped":
          settled.current.add(key);
          if (isShown(key)) show(undefined);
          // Not about the entry, whose restore would settle it unread.
          return changes.report(t("notice.deleteDropped"), about);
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
      changes.withdraw(about);
      answered(outcome);
    }

    send(
      { key },
      entry
        ? { type: "delete", kind: entry.kind, id: entry.id, mark: asked.covers[0]!.mark }
        : { type: "empty", mark: list.mark },
      [inbox],
      answered,
      late,
    );
  }

  const close = () => show(undefined);
  useBackCloses(!!question && !onLogin, close);

  const value: Trash = {
    snapshot: store.snapshot,
    restoring,
    receive,
    refresh,
    restore,
    ask,
  };

  return (
    <Context value={value}>
      {children}
      <Confirmation
        question={onLogin ? undefined : question}
        change={change}
        blocked={blocked}
        onAccept={accept}
        onClose={close}
        onConfirm={confirm}
      />
    </Context>
  );
}

"use client";

// Everything about tasks that must survive navigation inside the app: changes
// on their way, what the server last sent, the dialog with its input, and
// messages. It sits in the root layout: an ended session or a logout leads to
// the login without loading a new document, and after signing in it is all still
// there. The login shows none of it.
//
// The list shows the server's lists with the pending changes applied on top. No
// transition holds them, so that navigation never waits for a request.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { isUnknown, newer } from "@/lib/request";

import { loadSnapshot, sendChange, type Answer, type Outcome, type TaskRequest } from "./api";
import {
  changedValues,
  createInput,
  emptyDraft,
  isChanged,
  isOwnChange,
  rebase,
  sentDraft,
  toDraft,
  type Draft,
} from "./draft";
import { applyChange, type ListChange } from "./list-changes";
import { ownVersions } from "./own-versions";
import { SEND_TIMEOUT, sharedQueue as enqueue } from "@/lib/changes/send-queue";
import { isUnsaved, TaskDialog, type Editor } from "./task-dialog";
import type { Snapshot, TaskLists, TaskView } from "./types";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useReload } from "@/lib/changes/use-reload";

type Pending = { key: number; change: ListChange };

type Tasks = {
  /** The newest lists that the server sent. */
  snapshot: Snapshot | null;
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /** For a page that was rendered with lists. */
  receive: (snapshot: Snapshot) => void;
  toggle: (task: TaskView) => void;
  openTask: (task: TaskView) => void;
  openNew: () => void;
  /** Loads the lists until the server answers. */
  reload: () => Promise<void>;
  /** An error for the one notification of the app. It stays until dismissed. */
  report: (text: string, about?: number, entry?: string, signedOut?: boolean) => void;
  /** Takes back the errors about `entry` up to the change `key`. */
  settle: (entry: string, key: number) => void;
  /** A key for a change, newer than all before it. */
  stamp: () => number;
  /** Takes back an error that turned out to be wrong. */
  withdraw: (about: number) => void;
  inform: (text: string) => void;
  /** For a dialog elsewhere: what is shown already would cover its buttons. */
  cover: (open: boolean) => void;
};

const Context = createContext<Tasks | null>(null);

export function useTasks(): Tasks {
  const tasks = useContext(Context);
  if (!tasks) throw new Error("No TasksProvider.");
  return tasks;
}

/** The lists to show: the newest of the server, with the pending changes. */
export function useTaskLists(rendered: Snapshot): TaskLists {
  const { snapshot, pending, receive } = useTasks();
  useEffect(() => receive(rendered), [rendered, receive]);
  const newest = snapshot && snapshot.readAt > rendered.readAt ? snapshot : rendered;
  return pending.reduce<TaskLists>((lists, { change }) => applyChange(lists, change), newest);
}

/** A failed change without a dialog. `about` is the change, `order` when it failed. */
type Problem = {
  about: number;
  order: number;
  taskId?: string;
  text: string;
  signedOut: boolean;
};

/** More than these are only counted. */
const SHOWN_PROBLEMS = 3;

/** Why a change did not work, as a message key. */
const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
  not_found: "gone",
  invalid: "rejected",
  conflict: "changed",
  ok: "rejected",
} as const;

export function TasksProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Tasks");
  const onLogin = usePathname() === "/login";
  const [store, setStore] = useState<{ snapshot: Snapshot | null; pending: Pending[] }>({
    snapshot: null,
    pending: [],
  });
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<Editor[]>([]);
  // Errors stay until they are dismissed, and nothing replaces them.
  const [problems, setProblems] = useState<Problem[]>([]);
  const [info, setInfo] = useState<NotificationMessage>();
  // While a dialog is open, older errors would only cover its buttons.
  const [quietUntil, setQuietUntil] = useState(0);
  const problemCount = useRef(0);
  useEffect(() => {
    problemCount.current = problems.length;
  }, [problems]);
  const [said, setSaid] = useState({ id: 0, text: "" });
  const announcement = useAnnouncement(said.text, said.id);
  const counter = useRef(0);
  const nextKey = () => ++counter.current;
  const [versions] = useState(ownVersions);
  // The unanswered request of each task, to end it before the next one.
  const [requests] = useState(() => new Map<string, AbortController>());
  // For answers that arrive late, when the dialogs may have changed.
  const latestEditors = useRef(editors);
  useEffect(() => {
    latestEditors.current = editors;
  }, [editors]);

  const [receive] = useState(() => (snapshot: Snapshot) => {
    setStore((s) => {
      const next = newer(s.snapshot, snapshot);
      return next === s.snapshot ? s : { ...s, snapshot: next };
    });
  });
  // After a change with an unknown outcome.
  const reload = useReload(async () => {
    const loaded = await loadSnapshot(SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    receive(loaded);
    return true;
  });

  // Closing the tab would lose input and changes that are still on their way.
  const unsaved = store.pending.length > 0 || editors.some((e) => e.saving || isUnsaved(e));
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const announce = (text: string) => setSaid({ id: nextKey(), text });
  function report(text: string, about = nextKey(), taskId?: string, signedOut = false) {
    setProblems((all) => [...all, { about, taskId, order: nextKey(), text, signedOut }]);
  }
  const withdraw = (about: number) =>
    setProblems((all) => all.filter((problem) => problem.about !== about));
  function inform(text: string) {
    setInfo({ id: nextKey(), text });
    // It waits behind the errors, so say it now.
    if (problemCount.current > 0) announce(text);
  }
  const [covered, setCovered] = useState(false);
  function cover(open: boolean) {
    setCovered(open);
    if (!open) return;
    setQuietUntil(nextKey());
    setInfo(undefined);
  }
  function fail(outcome: Outcome, title: string, about?: number, taskId?: string) {
    report(explain(outcome, title), about, taskId, outcome.status === "signed_out");
  }
  /** A success settles what went wrong with this entry up to the change `key`. */
  const settle = (id: string, key: number) =>
    setProblems((all) => all.filter((p) => p.taskId !== id || p.about > key));
  const explain = (outcome: Outcome, title: string) =>
    t(`notice.${reasons[outcome.status]}`, { title });

  /**
   * Shows the change at once and sends it in its turn. `request` is built then,
   * so that it expects the versions that this page made before it.
   */
  function run(
    key: number,
    change: ListChange,
    request: () => TaskRequest,
    done: (outcome: Outcome) => void,
    late?: (outcome: Outcome) => void,
  ) {
    setStore((s) => ({ ...s, pending: [...s.pending, { key, change }] }));
    const taskId = change.type === "create" ? change.task.id : change.id;
    const send = async (): Promise<Answer> => {
      // An earlier change of this task that got no answer must not arrive after
      // this one.
      requests.get(taskId)?.abort();
      const controller = new AbortController();
      requests.set(taskId, controller);
      const started = Date.now();
      const sent = request();
      let answer = await sendChange(sent, controller.signal);
      // Completing and reopening state an intention, which also holds for a task
      // that was edited elsewhere. Not once the queue has given up on it: then
      // the user may have decided otherwise.
      if (
        (sent.type === "complete" || sent.type === "reopen") &&
        answer.outcome.status === "conflict" &&
        Date.now() - started < SEND_TIMEOUT
      ) {
        const input = { expectedVersion: answer.outcome.current.version };
        answer = await sendChange({ ...sent, input }, controller.signal);
      }
      if (requests.get(taskId) === controller) requests.delete(taskId);
      const { outcome } = answer;
      if (outcome.status === "ok" && outcome.changed) {
        versions.record(outcome.task.id, outcome.task.version);
      }
      return answer;
    };
    const succeeded = ({ status }: Outcome) => {
      if (status === "ok") settle(taskId, key);
    };
    const arrivedLate = ({ outcome, snapshot }: Answer) => {
      succeeded(outcome);
      // Its lists are of the time after the change, whenever that was.
      if (snapshot) receive(snapshot);
      void reload();
      late?.(outcome);
    };
    void enqueue(send, { outcome: { status: "timeout" } }, arrivedLate).then(
      ({ outcome, snapshot }) => {
        // In one step, so that the list never shows the state in between.
        setStore((s) => ({
          snapshot: newer(s.snapshot, snapshot),
          pending: s.pending.filter((other) => other.key !== key),
        }));
        succeeded(outcome);
        done(outcome);
        if (isUnknown(outcome) || (outcome.status === "ok" && !snapshot)) void reload();
      },
    );
  }

  /** Updates the editor, or shows it again if it was closed while saving. */
  function put(next: Editor) {
    // A dialog that comes back is not covered by older errors.
    if (!latestEditors.current.some((other) => other.key === next.key)) setQuietUntil(nextKey());
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => (other.key === next.key ? next : other))
        : [...all, next],
    );
  }
  const remove = ({ key }: Editor) => setEditors((all) => all.filter((other) => other.key !== key));

  function editorFor(base: TaskView | null, draft: Draft): Editor {
    return {
      key: nextKey(),
      newId: crypto.randomUUID(),
      base,
      draft,
      errors: {},
      saving: false,
      confirming: false,
      lost: [],
    };
  }

  function open(base: TaskView | null) {
    // They would move into the dialog and cover its buttons.
    setQuietUntil(nextKey());
    setInfo(undefined);
    // Before any that still wait, which are kept.
    const editor = editorFor(base, base ? toDraft(base) : emptyDraft);
    setEditors((all) => [editor, ...all]);
  }

  function succeeded(editor: Editor, intent: "save" | "trash") {
    remove(editor);
    const title = editor.draft.title.trim();
    if (intent === "trash") {
      return inform(t("notice.trashed", { title: editor.base!.title }));
    }
    announce(t(editor.base ? "announce.saved" : "announce.added", { title }));
  }

  /** What an answer means for the editor. `editor` is as it was when it was sent. */
  function finish(editor: Editor, intent: "save" | "trash", outcome: Outcome) {
    const { base, lost } = editor;
    const kept = { ...editor, saving: false, confirming: false, failure: undefined };
    const title = base?.title ?? editor.draft.title.trim();

    switch (outcome.status) {
      case "ok": {
        // A new task that the server already had, from an attempt without answer.
        if (!base && !outcome.changed && intent === "save") {
          return resend(kept, outcome.task, intent);
        }
        return succeeded(editor, intent);
      }
      case "conflict":
        return resend(kept, outcome.current, intent);
      case "not_found": {
        // Nothing left to lose: the user wanted it gone, or had not typed anything.
        if (intent === "trash" || !isUnsaved(editor)) {
          remove(editor);
          return fail(outcome, title);
        }
        return put({ ...kept, conflict: undefined, gone: true });
      }
      default: {
        const unknown = isUnknown(outcome) && intent === "save";
        return put({
          ...kept,
          lost: unknown ? [...lost, sentDraft(editor.draft)] : lost,
          failure: explain(outcome, title),
          signedOut: outcome.status === "signed_out",
        });
      }
    }
  }

  /**
   * The task is not as the dialog expected. If only this page's own lost
   * attempts changed it, carry on, else ask the user.
   */
  function resend(editor: Editor, current: TaskView, intent: "save" | "trash") {
    const { base, lost } = editor;
    const from = base && toDraft(base);
    const now = toDraft(current);
    const next = { ...editor, base: current, lost: [] };
    // The draft is what the user wants, all of it.
    if (isOwnChange(from, lost, now)) return intent === "trash" ? trash(next) : save(next);
    // What the user changed, on top of what the task has now.
    const draft = rebase(from ?? lost[0] ?? editor.draft, editor.draft, now);
    put({ ...next, draft, conflict: { current, intent } });
  }

  function save(editor: Editor) {
    const { base, draft, newId } = editor;
    const sent: Editor = { ...editor, saving: true, confirming: false, failure: undefined };
    const key = nextKey();
    let change: ListChange;
    let request: () => TaskRequest;

    if (!base) {
      const input = { ...createInput(draft), id: newId };
      change = {
        type: "create",
        task: {
          ...createInput(draft),
          id: newId,
          title: draft.title.trim(),
          status: "open",
          position: Number.MAX_SAFE_INTEGER,
          version: 1,
          pending: true,
        },
      };
      request = () => ({ type: "create", input });
    } else {
      const values = changedValues(toDraft(base), draft, editor.lost);
      if (Object.keys(values).length === 0) return succeeded(editor, "save");
      change = { type: "update", id: base.id, values };
      request = () => ({
        type: "update",
        id: base.id,
        input: { ...values, expectedVersion: versions.latest(base.id, base.version) },
      });
    }

    put(sent);
    run(
      key,
      change,
      request,
      (outcome) => finish(editor, "save", outcome),
      // The dialog waits with the input. Close it if nothing was typed since.
      (outcome) => {
        if (outcome.status !== "ok" || (!base && !outcome.changed)) return;
        const waiting = latestEditors.current.find((other) => other.key === editor.key);
        if (waiting && !waiting.saving) {
          // With newer input it stays, but what it said about the save is over.
          if (isChanged(editor.draft, waiting.draft)) put({ ...waiting, failure: undefined });
          else remove(editor);
        }
        announce(t("announce.saved", { title: outcome.task.title }));
      },
    );
  }

  function trash(editor: Editor) {
    const base = editor.base!;
    put({ ...editor, saving: true, confirming: false, failure: undefined });
    run(
      nextKey(),
      { type: "trash", id: base.id },
      () => ({
        type: "trash",
        id: base.id,
        input: { expectedVersion: versions.latest(base.id, base.version) },
      }),
      (outcome) => finish(editor, "trash", outcome),
      (outcome) => {
        if (outcome.status !== "ok") return;
        const waiting = latestEditors.current.find((other) => other.key === editor.key);
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        // What the user typed since would be lost with the dialog.
        if (waiting && isChanged(editor.draft, waiting.draft)) {
          return put({ ...waiting, gone: true, failure: undefined, conflict: undefined });
        }
        succeeded(editor, "trash");
      },
    );
  }

  function toggle(task: TaskView) {
    const completing = task.status === "open";
    const type = completing ? "complete" : "reopen";
    const key = nextKey();
    announce(t(completing ? "announce.completed" : "announce.reopened", { title: task.title }));
    run(
      key,
      { type, id: task.id },
      () => ({
        type,
        id: task.id,
        input: { expectedVersion: versions.latest(task.id, task.version) },
      }),
      (outcome) => {
        if (outcome.status === "ok") return;
        announce("");
        fail(outcome, task.title, key, task.id);
      },
    );
  }

  const editor = editors[0];

  /** Closes the dialog, unless that would lose input. Then it asks. */
  function close() {
    if (!editor) return;
    // While saving, the input is kept until the server has it.
    if (editor.saving || !isUnsaved(editor)) return remove(editor);
    // Never discards: a second Escape goes back to the form.
    put({ ...editor, confirming: !editor.confirming });
  }
  useBackCloses(!!editor && !onLogin, close);

  const shown = editor || covered ? problems.filter((problem) => problem.order > quietUntil) : problems;
  const lines = shown.slice(-SHOWN_PROBLEMS).map((problem) => problem.text);
  if (shown.length > SHOWN_PROBLEMS) {
    lines.push(t("notice.more", { count: shown.length - SHOWN_PROBLEMS }));
  }
  const errors: NotificationMessage | null = shown.length
    ? {
        id: `error ${shown.at(-1)!.order} ${shown.length}`,
        text: lines.join("\n"),
        link: shown.some((problem) => problem.signedOut)
          ? { href: "/login", text: t("loginAgain") }
          : undefined,
      }
    : null;

  const value: Tasks = {
    snapshot: store.snapshot,
    pending: store.pending,
    receive,
    toggle,
    openTask: open,
    openNew: () => open(null),
    reload,
    report,
    settle,
    stamp: nextKey,
    withdraw,
    inform,
    cover,
  };

  return (
    <Context value={value}>
      {children}
      <TaskDialog
        editor={onLogin ? undefined : editor}
        onClose={close}
        onChange={put}
        onSubmit={save}
        onTrash={trash}
        onDiscard={remove}
        onSaveAsNew={(gone) =>
          save({
            ...gone,
            base: null,
            newId: crypto.randomUUID(),
            gone: false,
            lost: [],
          })
        }
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Notification
        message={onLogin ? null : (errors ?? info ?? null)}
        tone={errors ? "error" : "info"}
        onDismiss={() =>
          errors
            ? setProblems((all) => all.filter((problem) => !shown.includes(problem)))
            : setInfo(undefined)
        }
      />
    </Context>
  );
}

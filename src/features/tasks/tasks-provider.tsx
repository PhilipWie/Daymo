"use client";

// Everything about tasks that must survive navigation inside the app: changes
// on their way, what the server last sent, the dialog with its input, and
// messages. It sits in the layout of the app, so every view can use it.
//
// The list shows the server's lists with the pending changes applied on top. No
// transition holds them, so that navigation never waits for a request.
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { useAnnouncement } from "@/components/ui/use-announcement";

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
import { retryUntilDone, SEND_TIMEOUT, sendQueue } from "./send-queue";
import { isUnsaved, TaskDialog, type Editor } from "./task-dialog";
import type { Snapshot, TaskLists, TaskView } from "./types";
import { useBackCloses } from "./use-back-closes";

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
  /** Creates a task without the dialog. It only opens if that fails. */
  add: (draft: Draft) => void;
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

const newer = (current: Snapshot | null, next: Snapshot | undefined) =>
  next && (!current || next.readAt >= current.readAt) ? next : current;

type Notice = NotificationMessage & { tone: "info" | "error"; about?: number };

/** Why a change did not work, as a message key. */
const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
  not_found: "gone",
  invalid: "rejected",
  conflict: "rejected",
  ok: "rejected",
} as const;

/** The change may have been made, although there is no answer that says so. */
const isUnknown = ({ status }: Outcome) =>
  status === "offline" || status === "timeout" || status === "server_error";

export function TasksProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Tasks");
  const [store, setStore] = useState<{ snapshot: Snapshot | null; pending: Pending[] }>({
    snapshot: null,
    pending: [],
  });
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<Editor[]>([]);
  const [notice, setNotice] = useState<Notice>();
  const [said, setSaid] = useState({ id: 0, text: "" });
  const announcement = useAnnouncement(said.text, said.id);
  const counter = useRef(0);
  const nextKey = () => ++counter.current;
  const [versions] = useState(ownVersions);
  const [enqueue] = useState(() => sendQueue());

  const [receive] = useState(() => (snapshot: Snapshot) => {
    setStore((s) => {
      const next = newer(s.snapshot, snapshot);
      return next === s.snapshot ? s : { ...s, snapshot: next };
    });
  });
  /** Loads the lists until the server answers, after a change with an unknown outcome. */
  const [reload] = useState(() =>
    retryUntilDone(async () => {
      const loaded = await loadSnapshot(SEND_TIMEOUT);
      if ("status" in loaded) return loaded.status === "signed_out";
      receive(loaded);
      return true;
    }),
  );
  // Ends a pause between two attempts.
  useEffect(() => {
    const online = () => void reload();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [reload]);

  // Closing the tab would lose input and changes that are still on their way.
  const unsaved = store.pending.length > 0 || editors.some((e) => e.saving || isUnsaved(e));
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const announce = (text: string) => setSaid({ id: nextKey(), text });
  const notify = (text: string, tone: Notice["tone"] = "error", about?: number) =>
    setNotice({ id: nextKey(), text, tone, about });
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
    const send = async (): Promise<Answer> => {
      const answer = await sendChange(request());
      const { outcome } = answer;
      if (outcome.status === "ok" && outcome.changed) {
        versions.record(outcome.task.id, outcome.task.version);
      }
      return answer;
    };
    const arrivedLate = ({ outcome, snapshot }: Answer) => {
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
        done(outcome);
        if (isUnknown(outcome) || (outcome.status === "ok" && !snapshot)) void reload();
      },
    );
  }

  /** Updates the editor, or shows it again if it was closed while saving. */
  function put(next: Editor) {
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
    // It would move into the dialog and cover its buttons.
    setNotice(undefined);
    setEditors([editorFor(base, base ? toDraft(base) : emptyDraft)]);
  }

  function succeeded(editor: Editor, intent: "save" | "trash") {
    remove(editor);
    const title = editor.draft.title.trim();
    if (intent === "trash") {
      return notify(t("notice.trashed", { title: editor.base!.title }), "info");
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
          return notify(explain(outcome, title));
        }
        return put({ ...kept, conflict: undefined, gone: true });
      }
      default: {
        const unknown = isUnknown(outcome) && intent === "save";
        return put({
          ...kept,
          lost: unknown ? [...lost, sentDraft(editor.draft)] : lost,
          failure: explain(outcome, title),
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
        setEditors((all) =>
          all.filter(
            (other) =>
              other.key !== editor.key || other.saving || isChanged(other.draft, editor.draft),
          ),
        );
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
        setEditors((all) => all.filter((other) => other.key !== editor.key || other.saving));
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
      () => ({ type, id: task.id }),
      (outcome) => {
        if (outcome.status === "ok") return;
        announce("");
        notify(explain(outcome, task.title), "error", key);
      },
      (outcome) => {
        if (outcome.status === "ok") setNotice((n) => (n?.about === key ? undefined : n));
      },
    );
  }

  function add(draft: Draft) {
    save(editorFor(null, draft));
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
  useBackCloses(!!editor, close);

  const value: Tasks = {
    snapshot: store.snapshot,
    pending: store.pending,
    receive,
    toggle,
    openTask: open,
    openNew: () => open(null),
    add,
  };

  return (
    <Context value={value}>
      {children}
      <TaskDialog
        editor={editor}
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
        message={notice ?? null}
        tone={notice?.tone}
        onDismiss={() => setNotice(undefined)}
      />
    </Context>
  );
}

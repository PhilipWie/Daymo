"use client";

// Everything about tasks that must survive navigation inside the app: changes
// on their way, what the server last sent, the dialogs with their input, and
// messages. It sits in the root layout: an ended session leads to the login
// without loading a new document, and after signing in it is all still there. The
// login shows none of it. A logout loads a new document, which starts empty.
//
// The views show the server's lists with the pending changes applied on top. No
// transition holds them, so that navigation never waits for a request.
//
// A view reads with `useTaskState` and changes through `useTasks`. A feature
// with changes of its own describes each as a `Command` and gives it to `send`.
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { QuickAddDialog } from "@/features/quick-add/quick-add-dialog";
import { useQuickAdd } from "@/features/quick-add/use-quick-add";
import { useUndo, type Attempt } from "@/features/history/use-undo";
import type { HistorySnapshot } from "@/features/history/types";
import { formatPlainDate } from "@/lib/format";
import { SEND_TIMEOUT, sharedQueue as enqueue } from "@/lib/changes/send-queue";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useReload } from "@/lib/changes/use-reload";

import { loadSnapshot, sendChange, type Answer, type Outcome } from "./api";
import { isUnknown, type Command, type Core } from "./core";
import type { Draft } from "./draft";
import { NameDialog } from "./name-dialog";
import { ownVersions } from "./own-versions";
import {
  emptyStore,
  findTask,
  followTask,
  merge,
  view,
  type Change,
  type Store,
} from "./state";
import { TaskDialog } from "./task-dialog";
import { inbox, listKey, type ListKey, type Snapshot, type State, type TaskView } from "./types";
import { useNameEditor } from "./use-name-editor";
import { useSubtaskAdds } from "./use-subtask-adds";
import { useTaskEditors } from "./use-task-editors";

type Pending = { key: number; change: Change };
export type Watcher = (change: Change, outcome: Outcome) => void;

type Tasks = {
  store: Store;
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /** For a page that was rendered with a snapshot. */
  receive: (snapshot: Snapshot) => void;
  /** Says which list is on screen, so that answers bring it. */
  show: (list: ListKey) => void;
  send: Core["send"];
  /**
   * Hears every answer to a change, also a late one, for a view that holds tasks
   * of its own, such as the search. Returns how to stop.
   */
  watch: (listener: Watcher) => () => void;
  /**
   * Hears that something may have been taken back, which arrives as lists and
   * not as a change. `ids` are the items that are known to be.
   */
  watchUndo: (listener: (ids: string[]) => void) => () => void;
  announce: (text: string) => void;
  toggle: (task: TaskView) => void;
  openTask: (task: TaskView) => void;
  /** A new task in this project, or in the Inbox. */
  openNew: (projectId?: string | null, input?: Partial<Draft>) => void;
  /** `projectId` is the project that is open, if one is. */
  openQuickAdd: (projectId: string | null) => void;
  /** Moves a task or subtask behind `after`, or to the first place with `null`. */
  reorder: (task: TaskView, after: string | null) => void;
  /** Moves a task to the trash, without the dialog. */
  trash: (task: TaskView) => void;
  subtasks: ReturnType<typeof useSubtaskAdds>;
  openProject: (id: string | null) => void;
  openTag: (id: string) => void;
  archive: (id: string, archived: boolean) => void;
  reorderProject: (id: string, after: string | null) => void;
  /** The lists to ask for: the one on screen, and these. */
  lists: (affected?: ListKey[]) => ListKey[];
  /** Loads the shown lists, and these, until the server answers. */
  reload: (affected?: ListKey[]) => Promise<void>;
  /** An error for the one notification of the app. It stays until dismissed. */
  report: (text: string, about?: number, entry?: string, signedOut?: boolean) => void;
  /** Takes back the errors about `entry` up to the change `key`. */
  settle: (entry: string, key: number) => void;
  /** A key for a change, newer than all before it. */
  stamp: () => number;
  /** Takes back an error that turned out to be wrong. */
  withdraw: (about: number) => void;
  inform: (text: string, link?: NotificationMessage["link"]) => void;
  /** A message with "Undo", if the change wrote something. */
  undoable: (
    text: string,
    changeId: string | null | undefined,
    title: string,
    link?: NotificationMessage["link"],
  ) => void;
  /** The history and undoing, see `useUndo`. */
  history: {
    snapshot: HistorySnapshot | null;
    receive: (snapshot: HistorySnapshot) => void;
    attempts: Record<string, Attempt>;
    undo: (changeId: string, title: string, redo?: boolean) => void;
    showPages: (pages: number) => void;
    dismiss: (changeId: string) => void;
  };
  /** For a dialog elsewhere: what is shown already would cover its buttons. */
  cover: (open: boolean) => void;
};

const Context = createContext<Tasks | null>(null);

export function useTasks(): Tasks {
  const tasks = useContext(Context);
  if (!tasks) throw new Error("No TasksProvider.");
  return tasks;
}

/**
 * The state to show: the newest of the server, from the page or from an answer,
 * with the pending changes. `list` is the one on screen.
 */
export function useTaskState(rendered: Snapshot, list?: ListKey): State {
  const { store, pending, receive, show } = useTasks();
  useEffect(() => receive(rendered), [rendered, receive]);
  useEffect(() => {
    if (list) show(list);
  }, [list, show]);
  return view(
    store,
    rendered,
    pending.map(({ change }) => change),
  );
}

/** A failed change without a dialog. `about` is the change, `order` when it failed. */
type Problem = {
  about: number;
  order: number;
  /** The item of the change, whose next success settles this. */
  item?: string;
  text: string;
  signedOut: boolean;
  link?: { href: string; text: string };
};

/** A message with a button stays longer, so that there is time to use it. */
const UNDO_DURATION = 10_000;

/**
 * For this long, a next occurrence that just appeared is not completed: a double
 * click on the one before it would complete it in the same go.
 */
const JUST_APPEARED = 500;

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

type Sent = { item: string; parent?: string | null; controller: AbortController };

/** The item that a change is about. */
function itemOf(change: Change): string {
  if ("task" in change) return change.task.id;
  if ("project" in change) return change.project.id;
  if ("tag" in change) return change.tag.id;
  return change.id;
}

export function TasksProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Tasks");
  const historyText = useTranslations("History");
  const onLogin = usePathname() === "/login";
  const [{ store, pending }, setData] = useState<{ store: Store; pending: Pending[] }>({
    store: emptyStore,
    pending: [],
  });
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
  const [watchers] = useState(() => new Set<Watcher>());
  const [watch] = useState(() => (listener: Watcher) => {
    watchers.add(listener);
    return () => void watchers.delete(listener);
  });
  const [undoWatchers] = useState(() => new Set<(ids: string[]) => void>());
  const [watchUndo] = useState(() => (listener: (ids: string[]) => void) => {
    undoWatchers.add(listener);
    return () => void undoWatchers.delete(listener);
  });
  const publish = (change: Change, outcome: Outcome) => {
    for (const listener of watchers) listener(change, outcome);
  };
  // When each next occurrence appeared.
  const [appeared] = useState(() => new Map<string, number>());
  const locale = useLocale();
  // The unanswered requests, to end those of an item before its next one.
  const [requests] = useState(() => new Set<Sent>());
  const state = view(
    store,
    null,
    pending.map(({ change }) => change),
  );
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  const [receive] = useState(() => (snapshot: Snapshot) => {
    setData((data) => {
      const next = merge(data.store, snapshot);
      return next === data.store ? data : { ...data, store: next };
    });
  });
  // Not state: only requests read it.
  const [onScreen] = useState(() => {
    let list: ListKey = inbox;
    return { get: () => list, set: (next: ListKey) => void (list = next) };
  });
  // Lists of changes with an unknown outcome.
  const [unsure] = useState(() => new Set<ListKey>());
  // After a change with an unknown outcome.
  const load = useReload(async () => {
    const lists = [...new Set([onScreen.get(), ...unsure])].slice(0, 4);
    const loaded = await loadSnapshot(lists, SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    for (const list of lists) unsure.delete(list);
    receive(loaded);
    return true;
  });
  const listsFor = (affected: ListKey[] = []) =>
    [...new Set([onScreen.get(), ...affected])].slice(0, 4);
  function reload(affected: ListKey[] = []) {
    for (const list of affected) unsure.add(list);
    return load();
  }

  const announce = (text: string) => setSaid({ id: nextKey(), text });
  function report(text: string, about = nextKey(), item?: string, signedOut = false) {
    setProblems((all) => [...all, { about, item, order: nextKey(), text, signedOut }]);
  }
  const withdraw = (about: number) =>
    setProblems((all) => all.filter((problem) => problem.about !== about));
  /** A success settles what went wrong with this item up to the change `key`. */
  const settle = (item: string, key: number) =>
    setProblems((all) => all.filter((p) => p.item !== item || p.about > key));
  function inform(
    text: string,
    link?: NotificationMessage["link"],
    action?: NotificationMessage["action"],
  ) {
    setInfo({ id: nextKey(), text, link, action });
    // It waits behind the errors, so say it now.
    if (problemCount.current > 0) announce(text);
  }
  // A dialog of another part of the app is open.
  const [covered, setCovered] = useState(false);
  function cover(open: boolean) {
    setCovered(open);
    if (open) quiet();
  }
  /** A dialog covers the messages of before. */
  function quiet() {
    setQuietUntil(nextKey());
    setInfo(undefined);
  }
  const history = useUndo({
    lists: () => listsFor(),
    receive,
    reload,
    record: versions.record,
    report: (text, about, signedOut, link) =>
      setProblems((all) => [...all, { about, order: nextKey(), text, signedOut, link }]),
    withdraw,
    inform,
    undone: (ids) => {
      for (const listener of undoWatchers) listener(ids);
    },
    stamp: nextKey,
  });
  function undoable(
    text: string,
    changeId: string | null | undefined,
    title: string,
    link?: NotificationMessage["link"],
  ) {
    const action = changeId
      ? { text: historyText("undo"), run: () => history.undo(changeId, title) }
      : undefined;
    inform(text, link, action);
  }
  const explain = (outcome: Outcome, title: string) =>
    t(`notice.${reasons[outcome.status]}`, { title });

  /** Shows the change at once and sends it in its turn. */
  function send({ change, request, lists = [], done, late }: Command) {
    const key = nextKey();
    setData((data) => ({ ...data, pending: [...data.pending, { key, change }] }));
    const item = itemOf(change);
    const parent =
      change.type === "create"
        ? change.task.parentId
        : findTask(latest.current.lists, item)?.parent?.id;
    const succeeded = ({ status }: Outcome) => {
      if (status === "ok") settle(item, key);
    };
    const touched = () => listsFor(lists);
    const attempt = async (): Promise<Answer> => {
      // An earlier change that got no answer must not arrive after this one: of
      // this item, or of its parent or subtasks, which change each other.
      for (const other of requests) {
        if (other.item === item || other.item === parent || other.parent === item) {
          other.controller.abort();
        }
      }
      const controller = new AbortController();
      const mine = { item, parent, controller };
      requests.add(mine);
      const started = Date.now();
      const sent = request();
      let answer = await sendChange(sent, touched(), controller.signal);
      // Completing and reopening state an intention, which also holds for a task
      // that was edited elsewhere. Not once the queue has given up on it: then
      // the user may have decided otherwise.
      if (
        (sent.type === "complete" || sent.type === "reopen") &&
        answer.outcome.status === "conflict" &&
        Date.now() - started < SEND_TIMEOUT
      ) {
        const input = { expectedVersion: answer.outcome.current.version };
        answer = await sendChange({ ...sent, input }, touched(), controller.signal);
      }
      requests.delete(mine);
      const { outcome } = answer;
      if (outcome.status === "ok") {
        for (const { id, from, to } of outcome.versions) versions.record(id, from, to);
      }
      return answer;
    };
    const arrivedLate = ({ outcome, snapshot }: Answer) => {
      succeeded(outcome);
      // Its lists are of the time after the change, whenever that was.
      if (snapshot) receive(snapshot);
      void reload();
      publish(change, outcome);
      late?.(outcome);
    };
    void enqueue(attempt, { outcome: { status: "timeout" } }, arrivedLate).then(
      ({ outcome, snapshot }) => {
        // In one step, so that the list never shows the state in between.
        setData((data) => ({
          store: snapshot ? merge(data.store, snapshot) : data.store,
          pending: data.pending.filter((other) => other.key !== key),
        }));
        succeeded(outcome);
        // In the same step as above, so that no view shows the state in between.
        publish(change, outcome);
        done(outcome, snapshot);
        if (isUnknown(outcome) || (outcome.status === "ok" && !snapshot)) {
          void reload(lists);
        }
      },
    );
    return key;
  }

  const core: Core = {
    send,
    nextKey,
    latestVersion: versions.latest,
    state: () => latest.current,
    announce,
    inform,
    undoable,
    reopenedSeries(title, next, changeId) {
      if (next.outcome !== "trashed" && next.outcome !== "kept") return;
      const date = next.dueDate ? formatPlainDate(next.dueDate, { locale }) : "";
      const key = next.outcome === "trashed" ? "notice.nextTaken" : "notice.nextKept";
      undoable(t(key, { title, date }), changeId, title);
    },
    report(outcome, title, about, item) {
      report(explain(outcome, title), about, item, outcome.status === "signed_out");
    },
    dismiss: withdraw,
    explain,
    hush: () => setQuietUntil(nextKey()),
  };

  const subtasks = useSubtaskAdds(core);
  const tasks = useTaskEditors(core, subtasks);
  // The opened tasks follow their changes too.
  const follow = useEffectEvent<Watcher>((change, outcome) => {
    if (outcome.status !== "ok") return;
    // A new task as the server has it, not as the pending view of it.
    tasks.follow(
      change.type === "create" ? { ...change, task: outcome.item as TaskView } : change,
    );
  });
  useEffect(() => watch((change, outcome) => follow(change, outcome)), [watch]);
  const names = useNameEditor(core);
  const quick = useQuickAdd(core, async () => {
    const loaded = await loadSnapshot([], SEND_TIMEOUT);
    if ("status" in loaded) return loaded;
    receive(loaded);
  });

  // Closing the tab would lose input and changes that are still on their way.
  const unsaved =
    pending.length > 0 ||
    tasks.unsaved ||
    names.unsaved ||
    subtasks.unsaved ||
    quick.unsaved ||
    history.unsaved;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  /** A change without a dialog: a failure is undone and explained in a message. */
  function act(
    change: Change,
    request: Command["request"],
    title: string,
    lists: ListKey[] = [],
    succeeded?: (outcome: Extract<Outcome, { status: "ok" }>) => void,
  ) {
    const key: number = send({
      change,
      request,
      lists,
      done: (outcome) => {
        if (outcome.status === "ok") return succeeded?.(outcome);
        announce("");
        core.report(outcome, title, key, itemOf(change));
      },
      late: (outcome) => {
        if (outcome.status !== "ok") return;
        core.dismiss(key);
        succeeded?.(outcome);
      },
    });
  }

  /**
   * Says what completing or reopening did. Completing always offers to undo it:
   * the task leaves the list, and reopening it would not take back the subtasks
   * completed along with it. Reopening offers it only where it did more than the
   * check box takes back.
   */
  function tell(task: TaskView, outcome: Extract<Outcome, { status: "ok" }>) {
    const { nextOccurrence: next, seriesEnded, ruleUnsupported, changed, changeId } = outcome;
    const completing = task.status === "open";
    // A subtask that is reopened reopens its parent, which is what repeats.
    const parent = findTask(latest.current.lists, task.id)?.parent;
    const series = completing ? task : (parent ?? task);
    const title = series.title;
    const date = next?.dueDate ? formatPlainDate(next.dueDate, { locale }) : "";
    if (next && completing && next.outcome !== "trashed") {
      if (next.outcome !== "kept") appeared.set(next.id, Date.now());
      return undoable(t("notice.nextDue", { title, date }), changeId, task.title);
    }
    if (next && !completing) return core.reopenedSeries(title, next, changeId);
    if (seriesEnded) return undoable(t("notice.seriesEnded", { title }), changeId, title);
    if (ruleUnsupported) return undoable(t("notice.unsupportedRule", { title }), changeId, title);
    if (!completing || !changed) return;
    // Nothing came, and it is not the end: the user has deleted the next one.
    const key = task.recurrenceRule ? "notice.noNext" : "notice.completed";
    undoable(t(key, { title: task.title }), changeId, task.title);
  }

  function toggle(task: TaskView) {
    const since = Date.now() - (appeared.get(task.id) ?? 0);
    if (task.status === "open" && since < JUST_APPEARED) return;
    const completing = task.status === "open";
    const type = completing ? "complete" : "reopen";
    announce(t(completing ? "announce.completed" : "announce.reopened", { title: task.title }));
    act(
      { type, id: task.id },
      () => ({
        type,
        id: task.id,
        input: { expectedVersion: versions.latest(task.id, task.version) },
      }),
      task.title,
      [listKey(task.projectId)],
      (outcome) => tell(task, outcome),
    );
  }

  function reorder(task: TaskView, after: string | null) {
    act(
      { type: "reorder", id: task.id, after },
      () => ({ type: "move", id: task.id, input: { after } }),
      task.title,
      [listKey(task.projectId)],
    );
  }

  function trash(task: TaskView) {
    announce(t("announce.trashed", { title: task.title }));
    const key: number = send({
      change: { type: "trash", id: task.id },
      request: () => ({
        type: "trash",
        id: task.id,
        input: { expectedVersion: versions.latest(task.id, task.version) },
      }),
      lists: [listKey(task.projectId)],
      done: (outcome) => {
        if (outcome.status === "ok") {
          const text = t("notice.trashed", { title: task.title });
          return undoable(text, outcome.changeId, task.title);
        }
        announce("");
        core.report(outcome, task.title, key, task.id);
      },
      late: (outcome) => {
        if (outcome.status === "ok") core.dismiss(key);
      },
    });
  }

  const projectById = (id: string) => latest.current.meta.projects.find((p) => p.id === id);

  function archive(id: string, archived: boolean) {
    const project = projectById(id);
    if (!project) return;
    announce(t(archived ? "announce.archived" : "announce.unarchived", { title: project.name }));
    act(
      { type: "project-update", id, values: { archived } },
      () => ({ type: archived ? "project-archive" : "project-unarchive", id }),
      project.name,
    );
  }

  function reorderProject(id: string, after: string | null) {
    const project = projectById(id);
    if (!project) return;
    act(
      { type: "project-reorder", id, after },
      () => ({ type: "project-move", id, input: { after } }),
      project.name,
    );
  }

  const { editor } = tasks;
  // The task of the dialog, for its subtasks. Of this render, not of the last
  // one: a list can arrive with the dialog. A completed task may be behind the
  // newest, which are all that a list has.
  const base = editor?.base;
  const opened = base?.status === "completed" ? tasks.opened[base.id] : undefined;
  const dialogTask =
    base &&
    (findTask(state.lists, base.id)?.task ??
      (opened && pending.reduce((task, { change }) => followTask(task, change), opened)));
  const nameEditor = names.editor;
  const { quickAdd } = quick;
  // One dialog at a time. The others wait, whatever they are about.
  const front = [
    { rank: editor?.rank, close: tasks.close },
    { rank: nameEditor?.rank, close: names.close },
    { rank: quickAdd?.rank, close: quick.close },
  ]
    .filter((dialog) => dialog.rank !== undefined)
    .sort((a, b) => a.rank! - b.rank!)[0];
  const open = !!front;
  useBackCloses(open && !onLogin, () => front?.close());
  const isFront = (rank: number | undefined) => !onLogin && rank === front?.rank;

  const shown = open || covered ? problems.filter((problem) => problem.order > quietUntil) : problems;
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
          : shown.map(({ link }) => link && { ...link, here: true }).findLast((link) => link),
      }
    : null;

  const value: Tasks = {
    store,
    pending,
    receive,
    show: onScreen.set,
    send,
    watch,
    watchUndo,
    announce,
    toggle,
    openTask: (task) => {
      quiet();
      tasks.openTask(task);
    },
    openNew: (projectId, input) => {
      quiet();
      tasks.openNew(projectId, input);
    },
    openQuickAdd: (projectId) => {
      quiet();
      quick.open(projectId);
    },
    reorder,
    trash,
    subtasks,
    openProject: (id) => {
      quiet();
      names.open("project", (id && projectById(id)) || null);
    },
    openTag: (id) => {
      quiet();
      names.open("tag", latest.current.meta.tags.find((tag) => tag.id === id) ?? null);
    },
    archive,
    reorderProject,
    lists: listsFor,
    reload,
    report,
    settle,
    stamp: nextKey,
    withdraw,
    inform,
    undoable,
    history,
    cover,
  };

  return (
    <Context value={value}>
      {children}
      <TaskDialog
        editor={isFront(editor?.rank) ? editor : undefined}
        task={dialogTask ?? undefined}
        meta={state.meta}
        onClose={tasks.close}
        onChange={tasks.put}
        onSubmit={tasks.save}
        onTrash={tasks.trash}
        onDiscard={tasks.remove}
        onSaveAsNew={tasks.saveAsNew}
      />
      <NameDialog
        editor={isFront(nameEditor?.rank) ? nameEditor : undefined}
        meta={state.meta}
        onClose={names.close}
        onChange={names.put}
        onSubmit={names.save}
        onRemove={names.trash}
        onDiscard={names.remove}
        onSaveAsNew={names.saveAsNew}
      />
      <QuickAddDialog
        quickAdd={isFront(quickAdd?.rank) ? quickAdd : undefined}
        // Not before the server has sent them: the time zone decides what "today" is.
        meta={store.meta ? state.meta : undefined}
        failures={tasks.failures}
        onClose={quick.close}
        onDiscard={quick.discard}
        onKeep={quick.keep}
        onType={quick.type}
        onRemove={quick.remove}
        onSubmit={(draft) => quick.submit(draft, tasks.create)}
        onDetails={(draft) => {
          quick.discard();
          tasks.openNew(draft.projectId || null, draft);
        }}
        onRetry={quick.refresh}
        onShowFailure={tasks.showFailed}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <Notification
        message={onLogin ? null : (errors ?? info ?? null)}
        duration={errors ? undefined : info?.action ? UNDO_DURATION : undefined}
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

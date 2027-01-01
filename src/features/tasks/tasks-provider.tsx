"use client";

// Everything about tasks that must survive navigation inside the app: changes
// on their way, what the server last sent, and the dialogs and the panel with
// their input.
// Messages, undo and the queue are shared, see `ChangesProvider`. It sits in the
// root layout: an ended session leads to the login without loading a new
// document, and after signing in it is all still there. The login shows none of
// it. A logout loads a new document, which starts empty.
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
import { createPortal } from "react-dom";

import {
  useChanges,
  useDialogTurn,
  useHoldErrors,
  useParticipant,
} from "@/components/changes/changes-provider";
import { useTaskFocus } from "@/features/focus/task-focus";
import { loadBlockTask } from "@/features/planning/api";
import { usePlanning, usePlanningParticipant } from "@/features/planning/planning-provider";
import { QuickAddDialog } from "@/features/quick-add/quick-add-dialog";
import { useQuickAdds } from "@/features/quick-add/use-quick-adds";
import { formatPlainDate } from "@/lib/format";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useUnsaved } from "@/lib/changes/unsaved";
import { useRefresh } from "@/lib/changes/use-refresh";
import { useReloadAt } from "@/lib/changes/use-reload-at";
import { sessionResumed } from "@/lib/request";

import { loadSnapshot, sendChange, type Answer, type Outcome } from "./api";
import { isUnknown, type Command, type Core } from "./core";
import type { Draft } from "./draft";
import { NameDialog } from "./name-dialog";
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
import { PanelTask } from "./task-panel";
import { all, listKey, taskListeners, type ListKey, type Meta, type Snapshot, type State, type TaskView, type UndoAsked, type UndoPart } from "./types";
import { useNameEditor } from "./use-name-editor";
import { useShownLists } from "./use-shown-lists";
import { useSubtaskAdds } from "./use-subtask-adds";
import { useTaskEditors, type Editor, type Tomorrow } from "./use-task-editors";

type Pending = { key: number; change: Change };
export type Watcher = (
  change: Change,
  outcome: Outcome,
  /** When the server read the lists of its answer, which is after the change. */
  readAt?: number,
) => void;

export type Postponement = {
  /** Tomorrow. */
  to: string;
  /** The task is due before it, so its due date moves. */
  due: boolean;
  /** The blocks of the task today, and the IDs of those that move. */
  blocks: { id: string; version: number }[];
  moved: string[];
};

type Tasks = {
  store: Store;
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /** These, and the tasks that are being created with a time block. */
  coming: Change[];
  /** Projects and tags, once the server has sent them. */
  meta: Meta | undefined;
  /** Reads them. Returns why it could not. */
  loadMeta: () => Promise<{ status: string } | undefined>;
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
  toggle: (task: TaskView) => void;
  /** Gives a task another date, time or estimate, as by dragging it. `text` says it. */
  reschedule: (
    task: TaskView,
    values: Partial<Pick<TaskView, "dueDate" | "dueTime" | "estimateMinutes">>,
    text: string,
  ) => void;
  /** Loads the task with this ID and opens its dialog. */
  openById: (id: string, title: string) => Promise<void>;
  /** Moves a task to tomorrow. */
  postpone: (task: TaskView, move: Postponement) => void;
  /** With `tomorrow`, the dialog offers to move the task there. */
  openTask: (task: TaskView, tomorrow?: Tomorrow) => void;
  /** Shows the task in the panel of the page. False if it has none. */
  openInPanel: (task: TaskView) => boolean;
  /** The task that the panel shows. */
  chosen: { id: string; title: string } | undefined;
  /** For the panel of a page: where its task is shown. */
  offerPanel: (node: HTMLElement | null) => void;
  /** The panel of a page is gone. */
  leavePanel: () => void;
  /** A new task in this project, or in the Inbox. */
  openNew: (projectId?: string | null, input?: Partial<Draft>) => void;
  /** `projectId` is the project that is open, if one is. */
  openQuickAdd: (projectId: string | null) => void;
  /** Quick add at the top of the Today view. */
  inlineQuickAdd: ReturnType<typeof useQuickAdds>["inline"];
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
  /**
   * Loads the shown lists, and these, until the server answers. `goOn` also while
   * the window is hidden, for a change whose answer is unknown.
   */
  reload: (affected?: ListKey[], goOn?: boolean) => Promise<void>;
  /** For a view of a list: it is read again every minute while there is one. */
  viewed: (view: { onReturn?: boolean }) => () => void;
};

const Context = createContext<Tasks | null>(null);

export function useTasks(): Tasks {
  const tasks = useContext(Context);
  if (!tasks) throw new Error("No TasksProvider.");
  return tasks;
}

/**
 * The state to show: the newest of the server, from the page or from an answer,
 * with the pending changes. `list` is the one on screen. It is read again every
 * minute, and with `onReturn` also whenever the window comes back.
 */
export function useTaskState(
  rendered: Snapshot,
  list?: ListKey,
  { onReturn }: { onReturn?: boolean } = {},
): State {
  const { store, coming, receive, show, reload, viewed } = useTasks();
  useEffect(() => {
    receive(rendered);
    sessionResumed();
  }, [rendered, receive]);
  useEffect(() => viewed({ onReturn }), [viewed, onReturn]);
  useEffect(() => {
    if (list) show(list);
  }, [list, show]);
  const state = view(store, rendered, coming);
  // Only the server knows which block of a task comes after the one that ends.
  useReloadAt(list && nextShownEnd(state.lists[list]), () => reload());
  return state;
}

/** When the first block ends that an open task shows and that has a later one. */
function nextShownEnd(list: State["lists"][ListKey] | undefined) {
  return list?.open
    .flatMap((task) => [task, ...task.subtasks])
    .flatMap(({ status, planned }) =>
      status === "open" && planned && planned.more > 0 ? planned.endsAt : [],
    )
    .sort()[0];
}

/**
 * For this long, a next occurrence that just appeared is not completed: a double
 * click on the one before it would complete it in the same go.
 */
const JUST_APPEARED = 500;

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

/** The item that a change is about. */
function itemOf(change: Change): string {
  if ("task" in change) return change.task.id;
  if ("project" in change) return change.project.id;
  if ("tag" in change) return change.tag.id;
  return change.id;
}

export function TasksProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Tasks");
  const onLogin = usePathname() === "/login";
  const [{ store, pending }, setData] = useState<{ store: Store; pending: Pending[] }>({
    store: emptyStore,
    pending: [],
  });
  const {
    report,
    settle,
    withdraw,
    inform,
    undoable,
    announce,
    quiet,
    hush,
    stamp,
    latestVersion,
    sendInTurn,
  } = useChanges();
  const [watchers] = useState(() => new Set<Watcher>());
  const [watch] = useState(() => (listener: Watcher) => {
    watchers.add(listener);
    return () => void watchers.delete(listener);
  });
  const publish = (change: Change, outcome: Outcome, readAt?: number) => {
    for (const listener of [...taskListeners, ...watchers]) listener(change, outcome, readAt);
  };
  // When each next occurrence appeared.
  const [appeared] = useState(() => new Map<string, number>());
  const locale = useLocale();
  const planning = usePlanning();
  const taskFocus = useTaskFocus();
  const coming: Change[] = [
    ...planning.pending.flatMap(({ change }) =>
      change.type === "create" && change.created
        ? { type: "create" as const, task: change.created.task }
        : [],
    ),
    ...pending.map(({ change }) => change),
  ];
  const state = view(store, null, coming);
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
  const { show, listsFor, reload, refresh } = useShownLists(
    () => !!latest.current.lists[all],
    receive,
  );
  // One refresh for all views of lists, such as the navigation and the page.
  const [views] = useState(() => new Set<object>());
  const [returns, setReturns] = useState(0);
  const [viewed] = useState(() => ({ onReturn }: { onReturn?: boolean }) => {
    const view = {};
    views.add(view);
    if (onReturn) setReturns((count) => count + 1);
    return () => {
      views.delete(view);
      if (onReturn) setReturns((count) => count - 1);
    };
  });
  useRefresh(() => (views.size ? refresh() : undefined), { onReturn: returns > 0 });
  // At the login nobody is signed in any more.
  useEffect(() => {
    if (onLogin) sessionResumed();
  }, [onLogin]);

  useParticipant({
    ask: (): UndoAsked => ({ lists: listsFor() }),
    take: (parts) => {
      const { tasks } = parts as UndoPart;
      if (tasks) receive(tasks);
      return !!tasks;
    },
    // Called when the outcome of an undo is unknown, or its answer brought no lists.
    reload: () => reload([], true),
  });
  const explain = (outcome: Outcome, title: string) =>
    t(`notice.${reasons[outcome.status]}`, { title });

  /** Shows the change at once and sends it in its turn. */
  function send({ change, request, lists = [], done, late }: Command) {
    const key = stamp();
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
    sendInTurn<Answer>({
      item,
      parent,
      request: async (signal) => {
        const started = Date.now();
        const sent = request();
        const answer = await sendChange(sent, touched(), signal);
        // Completing and reopening state an intention, which also holds for a
        // task that was edited elsewhere. Not once the queue has given up on it:
        // then the user may have decided otherwise.
        if (
          (sent.type === "complete" || sent.type === "reopen") &&
          answer.outcome.status === "conflict" &&
          Date.now() - started < SEND_TIMEOUT
        ) {
          const input = { expectedVersion: answer.outcome.current.version };
          return sendChange({ ...sent, input }, touched(), signal);
        }
        return answer;
      },
      done: ({ outcome, snapshot }) => {
        // In one step, so that the list never shows the state in between.
        setData((data) => ({
          store: snapshot ? merge(data.store, snapshot) : data.store,
          pending: data.pending.filter((other) => other.key !== key),
        }));
        succeeded(outcome);
        // In the same step as above, so that no view shows the state in between.
        publish(change, outcome, snapshot?.readAt);
        done(outcome, snapshot);
        if (isUnknown(outcome) || (outcome.status === "ok" && !snapshot)) {
          void reload(lists, isUnknown(outcome));
        }
      },
      late: ({ outcome, snapshot }) => {
        succeeded(outcome);
        // Its lists are of the time after the change, whenever that was.
        if (snapshot) receive(snapshot);
        void reload();
        publish(change, outcome, snapshot?.readAt);
        late?.(outcome);
      },
    });
    return key;
  }

  const core: Core = {
    send,
    nextKey: stamp,
    latestVersion,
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
    hush,
  };

  const subtasks = useSubtaskAdds(core);
  const tasks = useTaskEditors(core, subtasks);
  const [panelNode, setPanelNode] = useState<HTMLElement | null>(null);
  const { panelEditor } = tasks;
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
  async function loadMeta() {
    const loaded = await loadSnapshot([], SEND_TIMEOUT);
    if ("status" in loaded) return loaded;
    receive(loaded);
  }
  const quickAdds = useQuickAdds(
    core,
    loadMeta,
    // Not before the server has sent them: the time zone decides what "today" is.
    store.meta ? state.meta : undefined,
    tasks,
  );
  const quick = quickAdds.dialog;

  // Leaving the page would lose input and changes that are still on their way.
  useUnsaved(
    pending.length > 0 ||
      tasks.unsaved ||
      names.unsaved ||
      subtasks.unsaved ||
      quickAdds.unsaved,
  );

  // Planning a task changes its planned time, and can open it from its block.
  usePlanningParticipant({
    // Also the list of the task in the dialog, which may not be the one on screen.
    ask: (change) => {
      const made = change.type === "create" ? change.created?.task : undefined;
      const also = [tasks.editor?.base, panelEditor?.base, made].flatMap((task) =>
        task ? listKey(task.projectId) : [],
      );
      return { lists: listsFor(also) };
    },
    take: ({ tasks }) => {
      if (tasks) receive(tasks);
      return !!tasks;
    },
    reload: () => void reload([], true),
    openTask: (task, snapshot) => {
      receive(snapshot);
      // Not a second time, beside the panel that has it.
      if (panelNode && panelEditor?.base?.id === task.id) tasks.openPanel(task);
      else tasks.openTask(task);
    },
  });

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
    // What is in focus is not ended by itself.
    const finish = completing && changed ? taskFocus?.offerFinish(task.id) : undefined;
    const say = (text: string, about: string) =>
      undoable(text, changeId, about, undefined, finish);
    if (next && completing && next.outcome !== "trashed") {
      if (next.outcome !== "kept") appeared.set(next.id, Date.now());
      return say(t("notice.nextDue", { title, date }), task.title);
    }
    if (next && !completing) return core.reopenedSeries(title, next, changeId);
    if (seriesEnded) return say(t("notice.seriesEnded", { title }), title);
    if (ruleUnsupported) return say(t("notice.unsupportedRule", { title }), title);
    if (!completing || !changed) return;
    // Nothing came, and it is not the end: the user has deleted the next one.
    const key = task.recurrenceRule ? "notice.noNext" : "notice.completed";
    say(t(key, { title: task.title }), task.title);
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
        input: { expectedVersion: latestVersion(task.id, task.version) },
      }),
      task.title,
      [listKey(task.projectId)],
      (outcome) => tell(task, outcome),
    );
  }

  function reschedule(
    task: TaskView,
    values: Partial<Pick<TaskView, "dueDate" | "dueTime" | "estimateMinutes">>,
    text: string,
  ) {
    const { id, title } = task;
    announce(text);
    act(
      { type: "update", id, values },
      () => ({
        type: "update",
        id,
        input: { ...values, expectedVersion: latestVersion(id, task.version) },
      }),
      title,
      [listKey(task.projectId)],
      ({ changed, changeId }) => {
        if (changed) undoable(text, changeId, title);
      },
    );
  }

  // A second click must not open a second dialog.
  const [loading] = useState(() => new Set<string>());
  async function openById(id: string, title: string) {
    if (loading.has(id)) return;
    loading.add(id);
    quiet();
    const reply = await loadBlockTask(id);
    loading.delete(id);
    if ("status" in reply) return core.report(reply as Outcome, title);
    receive(reply.snapshot);
    tasks.openTask(reply.task);
  }

  function postpone(task: TaskView, { to, due, blocks, moved }: Postponement) {
    const { id, title } = task;
    announce(t("announce.postponed", { title }));
    act(
      { type: "postpone", id, dueDate: due ? to : undefined, blocks: moved },
      () => ({
        type: "postpone",
        id,
        input: {
          to,
          expectedVersion: latestVersion(id, task.version),
          blocks: blocks.map((block) => ({
            id: block.id,
            version: latestVersion(block.id, block.version),
          })),
        },
      }),
      title,
      [listKey(task.projectId)],
      ({ changed, changeId }) => {
        if (changed) undoable(t("notice.postponed", { title }), changeId, title);
      },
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
        input: { expectedVersion: latestVersion(task.id, task.version) },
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
  // The task of an editor, for its subtasks. Of this render, not of the last
  // one: a list can arrive with the dialog. A completed task may be behind the
  // newest, which are all that a list has.
  function taskOf(base: TaskView | null | undefined) {
    if (!base) return;
    const opened = base.status === "completed" ? tasks.opened[base.id] : undefined;
    return (
      findTask(state.lists, base.id)?.task ??
      (opened && pending.reduce((task, { change }) => followTask(task, change), opened))
    );
  }
  const panelTask = taskOf(panelEditor?.base);
  tasks.sync(panelTask);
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
  // The calendar has dialogs too.
  const turn = useDialogTurn("tasks", front?.rank);
  useBackCloses(turn && !onLogin, () => front?.close());
  useHoldErrors(open);
  const isFront = (rank: number | undefined) => turn && !onLogin && rank === front?.rank;

  /** Closes the editor of a task and drops what was typed, also to add subtasks. */
  function discard(editor: Editor) {
    if (editor.panel) tasks.discardPanel(editor);
    else tasks.remove(editor);
    // What could not be added stays: it reports a failed save.
    if (editor.base) subtasks.clearText(editor.base.id);
  }

  const value: Tasks = {
    store,
    pending,
    coming,
    meta: store.meta ? state.meta : undefined,
    loadMeta,
    receive,
    show,
    send,
    watch,
    toggle,
    reschedule,
    openById,
    postpone,
    openTask: (task, tomorrow) => {
      quiet();
      tasks.openTask(task, tomorrow);
    },
    openInPanel: (task) => {
      if (!panelNode) return false;
      quiet();
      tasks.openPanel(task);
      return true;
    },
    chosen:
      panelNode && panelEditor
        ? {
            id: panelEditor.base?.id ?? panelEditor.newId,
            title: panelEditor.base?.title ?? panelEditor.draft.title,
          }
        : undefined,
    offerPanel: setPanelNode,
    leavePanel: tasks.leavePanel,
    openNew: (projectId, input) => {
      quiet();
      tasks.openNew(projectId, input);
    },
    openQuickAdd: (projectId) => {
      quiet();
      quick.open(projectId);
    },
    inlineQuickAdd: quickAdds.inline,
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
    viewed,
  };

  return (
    <Context value={value}>
      {children}
      {panelNode &&
        panelEditor &&
        createPortal(
          <PanelTask
            key={panelEditor.key}
            asked={tasks.asked}
            editor={panelEditor}
            task={panelTask}
            meta={state.meta}
            onClose={tasks.closePanel}
            onChange={tasks.put}
            onSubmit={tasks.save}
            onTrash={tasks.trash}
            onDiscard={discard}
            onSaveAsNew={tasks.saveAsNew}
          />,
          panelNode,
        )}
      <TaskDialog
        editor={isFront(editor?.rank) ? editor : undefined}
        task={taskOf(editor?.base)}
        meta={state.meta}
        onClose={tasks.close}
        onChange={tasks.put}
        onSubmit={tasks.save}
        onTrash={tasks.trash}
        onDiscard={discard}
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
        {...quickAdds.dialogActions}
        quickAdd={isFront(quickAdd?.rank) ? quickAdd : undefined}
      />
    </Context>
  );
}

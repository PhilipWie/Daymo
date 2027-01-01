// The task dialogs and the panel with their input. See `tasks-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { focusFirst, lastResort, titleButton } from "@/components/focus-beside";

import type { Outcome, TaskRequest } from "./api";
import { isUnknown, type Core } from "./core";
import {
  changedValues,
  createInput,
  emptyDraft,
  isChanged,
  isOwnChange,
  rebase,
  resolveTags,
  restartable,
  sentDraft,
  settle,
  toDraft,
  type Draft,
  type FieldName,
} from "./draft";
import { fieldOfProblem } from "@/lib/recurrence/repeat";
import { followTask, type Change } from "./state";
import { listKey, type TagView, type TaskView } from "./types";

/** How to move the task to tomorrow, asked anew each time. Nothing if it cannot. */
export type Tomorrow = () => (() => void) | undefined;

export type Editor = {
  key: number;
  /** Of all waiting dialogs, task or name, the lowest is shown. */
  rank: number;
  /** The ID that a new task gets, so that sending it again creates no second one. */
  newId: string;
  /** The task as the user last saw it, or `null` for a new one. */
  base: TaskView | null;
  /** What a new task started with. */
  initial: Draft;
  draft: Draft;
  errors: Partial<Record<FieldName, string>>;
  saving: boolean;
  /** Asking whether to discard the input. */
  confirming: boolean;
  /** What was sent without getting an answer, and may have been saved. */
  lost: Draft[];
  /** The series was to start again when the task turned out to differ. */
  restarting?: boolean;
  /** Moves the task to tomorrow, for one that was opened from the Today view. */
  tomorrow?: Tomorrow;
  /** The task was moved to the trash elsewhere. */
  gone?: boolean;
  /** Why the last attempt to save failed. */
  failure?: string;
  /** A new task whose save failed waits until the user asks for it. */
  held?: boolean;
  /** It failed because the session has ended. */
  signedOut?: boolean;
  /** The task was changed elsewhere, and this is what the user wanted to do. */
  conflict?: { current: TaskView; intent: "save" | "trash" };
  /** Shown in the panel beside a list, not in a dialog. At most one is. */
  panel?: true;
  /** Of the panel: the task to show once its input is discarded. */
  then?: TaskView;
  /** Of the panel: the rows beside the task that it sends to the trash. */
  near?: string[];
};

export const isUnsaved = (editor: Editor) =>
  isChanged(editor.base ? toDraft(editor.base) : editor.initial, editor.draft);

/** Whether closing it, or leaving its page, would take something from the user. */
const holds = (editor: Editor) =>
  editor.saving ||
  !!editor.failure ||
  !!editor.conflict ||
  !!editor.gone ||
  Object.keys(editor.errors).length > 0 ||
  isUnsaved(editor);

/** Whether the version in the lists says more than the one of the editor. */
const outdated = (base: TaskView, task: TaskView) =>
  task.version >= base.version &&
  (task.version > base.version ||
    task.status !== base.status ||
    !task.pending !== !base.pending ||
    task.recurrenceStart !== base.recurrenceStart ||
    isChanged(toDraft(base), toDraft(task)));

/** The rows next to that of a task, the following one first. */
function rowsBeside(id: string) {
  const row = document.querySelector(`[data-section] [data-task="${id}"]`);
  const rows = [...(row?.closest("[data-section]")?.querySelectorAll("[data-task]") ?? [])];
  const at = rows.indexOf(row!);
  if (at < 0) return;
  return [rows[at + 1], rows[at - 1]].flatMap((other) => other?.getAttribute("data-task") ?? []);
}

/** To the first of these rows that takes the focus. */
function focusRows(ids: string[]) {
  for (const id of ids) {
    if (focusFirst(document, `[data-section] [data-task="${id}"] [data-title]`)) return;
  }
  if (!focusFirst(document, lastResort)) focusFirst(document, titleButton);
}

type Subtasks = {
  /** Creates a subtask. A repeated ID creates no second one. */
  add: (parent: TaskView, subtask: { id: string; title: string }) => void;
  /** Adds what is typed into the field of this task. */
  submit: (parent: TaskView) => void;
};

/** Who is told about a task that is created without a dialog. */
export type Quiet = {
  saved: () => void;
  /** It was not saved, so the dialog with the input waits now. */
  failed: () => void;
  /** Whether the dialog may not appear by itself now, see `failed`. */
  holds?: () => boolean;
};

export function useTaskEditors(core: Core, subtasks: Subtasks) {
  const t = useTranslations("Tasks");
  // The first dialog is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<Editor[]>([]);
  // For answers that arrive late, when the dialogs may have changed.
  const latest = useRef(editors);
  // The tasks that were opened, kept up to date: the dialog needs their
  // subtasks, also when no list has the task.
  const [opened, setOpened] = useState<Record<string, TaskView>>({});
  useEffect(() => {
    latest.current = editors;
  }, [editors]);
  const panelEditor = editors.find((other) => other.panel);
  // Counts the requests to move the focus to the panel.
  const [asked, setAsked] = useState(0);
  // Where the focus goes once the panel has lost its task.
  const [returnTo, setReturnTo] = useState<string[]>();
  useEffect(() => {
    const focused = document.activeElement;
    // Not if the user has moved on meanwhile.
    if (focused && focused !== document.body && focused.tagName !== "MAIN") return;
    if (returnTo) focusRows(returnTo);
  }, [returnTo]);

  /** Updates the editor, or has it wait again if it was closed while saving. */
  function put(next: Editor) {
    if (!next.held && !latest.current.some((other) => other.key === next.key)) core.hush();
    const rank = core.nextKey();
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) =>
            // Where it is now, also if it was sent from somewhere else.
            other.key === next.key ? { ...next, rank: other.rank, panel: other.panel } : other,
          )
        : [...all, { ...next, rank, panel: undefined }],
    );
  }
  const remove = ({ key }: Editor) => setEditors((all) => all.filter((other) => other.key !== key));

  function editorFor(base: TaskView | null, draft: Draft): Editor {
    const key = core.nextKey();
    return {
      key,
      // Before any that still wait, which are kept.
      rank: -key,
      newId: crypto.randomUUID(),
      base,
      initial: draft,
      draft,
      errors: {},
      saving: false,
      confirming: false,
      lost: [],
    };
  }

  function show(editor: Editor) {
    setEditors((all) => [editor, ...all]);
  }

  function openTask(task: TaskView, tomorrow?: Tomorrow) {
    setOpened((all) => ({ ...all, [task.id]: task }));
    show({ ...editorFor(task, toDraft(task)), tomorrow });
  }

  /** Puts the task into the panel, in place of what it has. */
  function fill(task: TaskView) {
    setOpened((all) => ({ ...all, [task.id]: task }));
    const next: Editor = { ...editorFor(task, toDraft(task)), panel: true };
    setEditors((all) => [...all.filter((other) => !other.panel), next]);
    setAsked((count) => count + 1);
  }

  /** Chooses a task for the panel. Input there is asked about first. */
  function openPanel(task: TaskView) {
    const current = panelEditor;
    if (current?.base?.id === task.id) return setAsked((count) => count + 1);
    // While saving, it goes on as a dialog that only appears if that fails.
    if (current && !current.saving && isUnsaved(current)) {
      return put({ ...current, confirming: true, then: task });
    }
    fill(task);
  }

  /** Like `close`, for the panel. */
  function closePanel() {
    const current = panelEditor;
    if (!current) return;
    if (!current.saving && isUnsaved(current)) {
      return put({ ...current, confirming: !current.confirming, then: undefined });
    }
    focusRows([current.base?.id ?? current.newId]);
    remove(current);
  }

  /** The user chose to lose the input of the panel. */
  function discardPanel(editor: Editor) {
    if (editor.then) return fill(editor.then);
    focusRows([editor.base?.id ?? editor.newId]);
    remove(editor);
  }

  /** The panel is gone. What would be lost goes on in a dialog. */
  function leavePanel() {
    // Behind the dialogs that are there.
    const rank = core.nextKey();
    setEditors((all) => {
      const current = all.find((other) => other.panel);
      if (!current) return all;
      const rest = all.filter((other) => other !== current);
      const dialog = { ...current, panel: undefined, then: undefined, confirming: false, rank };
      // A save on its way comes back by itself if it fails.
      return holds(current) && !current.saving ? [...rest, dialog] : rest;
    });
  }

  /** A panel without input follows its task, so that saving finds no conflict. */
  function sync(task: TaskView | undefined) {
    const current = panelEditor;
    if (!current?.base || !task || current.confirming || holds(current)) return;
    if (!outdated(current.base, task)) return;
    setEditors((all) =>
      all.map((other) =>
        other === current ? { ...current, base: task, draft: toDraft(task) } : other,
      ),
    );
  }

  /**
   * Takes away the editor of what the server has done. The panel stays on a task
   * that it has saved.
   */
  function finished(editor: Editor, saved?: TaskView) {
    const inPanel = !!latest.current.find((other) => other.key === editor.key)?.panel;
    let next: Editor | undefined;
    if (inPanel && saved) {
      // The same key, so that the focus stays on its button.
      next = { ...editorFor(saved, toDraft(saved)), key: editor.key, panel: true };
      // The answer to a save has no subtasks and no planned time.
      setOpened((all) => {
        const { subtasks, planned } = all[saved.id] ?? saved;
        return { ...all, [saved.id]: { ...saved, subtasks, planned } };
      });
    } else if (inPanel) {
      setReturnTo(editor.near ?? []);
    }
    setEditors((all) =>
      all.flatMap((other) => {
        if (other.key !== editor.key) return other;
        return next && other.panel ? { ...next, rank: other.rank } : [];
      }),
    );
  }

  /** A change that the server has made. */
  function follow(change: Change) {
    setOpened((all) =>
      Object.fromEntries(
        Object.entries(all).map(([id, task]) => [id, followTask(task, change)]),
      ),
    );
  }

  /**
   * Creates a task without showing its dialog. If that does not work, the dialog
   * appears with the input, like after a failed save from the dialog itself.
   * Returns the ID of the task.
   */
  function create(draft: Draft, quiet: Quiet): string {
    const editor = editorFor(null, draft);
    save({ ...editor, initial: emptyDraft }, undefined, quiet);
    return editor.newId;
  }

  /** New tasks whose save failed. What `failures` counts, `showFailed` shows. */
  const failedNew = editors.filter(
    (other) => !other.panel && !other.base && other.failure && !other.saving,
  );

  /** Shows the first of them before everything else. */
  function showFailed() {
    const failed = failedNew[0];
    if (!failed) return;
    const rank = -core.nextKey();
    setEditors((all) => [
      { ...failed, rank, held: false },
      ...all.filter((other) => other.key !== failed.key),
    ]);
  }

  /** Lets the held ones appear, once what they waited for is gone. */
  const release = () =>
    setEditors((all) =>
      all.some((other) => other.held) ? all.map((other) => ({ ...other, held: false })) : all,
    );

  function openNew(projectId: string | null = null, input: Partial<Draft> = {}) {
    const draft = { ...emptyDraft, projectId: projectId ?? "" };
    show({ ...editorFor(null, draft), draft: { ...draft, ...input } });
  }

  function succeeded(
    editor: Editor,
    intent: "save" | "trash",
    changeId?: string | null,
    /** The task as it is saved now. */
    saved?: TaskView,
  ) {
    finished(editor, saved);
    const title = editor.draft.title.trim();
    if (intent === "trash") {
      const text = t("notice.trashed", { title: editor.base!.title });
      return core.undoable(text, changeId, editor.base!.title);
    }
    // An edit overwrites what was there, so it can be taken back. A new task
    // is there to see.
    if (editor.base && changeId) {
      return core.undoable(t("notice.saved", { title }), changeId, title);
    }
    core.announce(t(editor.base ? "announce.saved" : "announce.added", { title }));
  }

  /** What an answer means for the editor. `editor` is as it was when it was sent. */
  function finish(
    editor: Editor,
    intent: "save" | "trash",
    outcome: Outcome,
    /** The tags of the answer, which the state may not have yet. */
    known = core.state().meta.tags,
  ) {
    const { base, lost } = editor;
    const kept = {
      ...editor,
      saving: false,
      confirming: false,
      then: undefined,
      failure: undefined,
    };
    const title = base?.title ?? editor.draft.title.trim();

    switch (outcome.status) {
      case "ok": {
        // A new task that the server already had, from an attempt without answer.
        if (!base && !outcome.changed && intent === "save") {
          return resend(kept, outcome.item as TaskView, intent, known);
        }
        const saved = intent === "save" ? (outcome.item as TaskView) : undefined;
        return succeeded(editor, intent, outcome.changeId, saved);
      }
      case "conflict":
        return resend(kept, outcome.current as TaskView, intent, known);
      case "not_found": {
        // Nothing left to lose: the user wanted it gone, or had not typed anything.
        if (intent === "trash" || !isUnsaved(editor)) {
          finished(editor);
          return core.report(outcome, title);
        }
        return put({ ...kept, conflict: undefined, gone: true });
      }
      default: {
        const unknown = isUnknown(outcome) && intent === "save";
        const reason = outcome.status === "invalid" ? outcome.reason : undefined;
        let { draft } = editor;
        let failure = core.explain(outcome, title);
        // What no longer exists leaves the draft, and everything else stays.
        if (reason === "project_not_found") {
          draft = { ...draft, projectId: "" };
          failure = t("notice.projectGone", { title });
        }
        if (reason === "tag_not_found") {
          draft = {
            ...draft,
            tags: draft.tags.filter((key) =>
              key.startsWith("new:") ? true : known.some((tag) => tag.id === key),
            ),
          };
          failure = t("notice.tagGone", { title });
        }
        const errors: Editor["errors"] = {};
        if (outcome.status === "invalid") {
          const { problem } = outcome;
          if (problem) errors[fieldOfProblem(problem)] = t(`error.rule.${problem}`);
          if (reason === "recurrence_without_date") {
            errors.dueDate = t("error.repeatWithoutDate");
          }
          if (reason === "recurrence_ends_before_start") {
            errors.until = t("error.endsBeforeStart");
          }
          if (reason === "recurrence_on_subtask" || reason === "recurring_task_to_subtask") {
            errors.repeat = t(`error.${reason}`);
          }
        }
        return put({
          ...kept,
          errors,
          draft,
          lost: unknown ? [...lost, sentDraft(editor.draft)] : lost,
          failure,
          signedOut: outcome.status === "signed_out",
        });
      }
    }
  }

  /**
   * The task is not as the dialog expected. If only this page's own lost
   * attempts changed it, carry on, else ask the user.
   */
  function resend(editor: Editor, current: TaskView, intent: "save" | "trash", known: TagView[]) {
    const { base, lost } = editor;
    const from = base && toDraft(base);
    const now = toDraft(current);
    // Measured against the date that the user saw, not the one the task has now.
    const restarting =
      editor.restarting ||
      (editor.draft.restart && !!from && restartable(from, editor.draft));
    const next = { ...editor, base: current, lost: [], restarting };
    // The draft is what the user wants, all of it.
    if (isOwnChange(from, lost, now, known)) {
      return intent === "trash" ? trash(next) : save(next, { tags: known });
    }
    // What the user changed, on top of what the task has now.
    const mine = { ...editor.draft, tags: resolveTags(editor.draft.tags, known) };
    const draft = rebase(from ?? lost[0] ?? mine, mine, now);
    put({ ...next, draft, conflict: { current, intent } });
  }

  /** `repeat` is set when the page sends it again, not the user. */
  function save(given: Editor, repeat?: { tags: TagView[] }, quiet?: Quiet) {
    const tags = repeat?.tags ?? core.state().meta.tags;
    const { base, newId } = given;
    let draft = settle(given.draft, tags, () => crypto.randomUUID());
    if (base) {
      // Subtasks of a saved task are changes of their own, also what an attempt
      // to create it did not bring along.
      for (const subtask of draft.subtasks) subtasks.add(base, subtask);
      // Only for the user: a repeat would take the text as it was back then, and
      // add it a second time.
      if (!base.parentId && !repeat) subtasks.submit(base);
      draft = { ...draft, subtasks: [] };
    }
    const editor = { ...given, draft };
    const sent: Editor = {
      ...editor,
      saving: true,
      confirming: false,
      then: undefined,
      failure: undefined,
    };
    let change: Change;
    let request: () => TaskRequest;
    let lists: string[];

    if (!base) {
      const input = { ...createInput(draft, tags), id: newId };
      const { title, notes, priority, dueDate, dueTime, projectId, estimateMinutes } = input;
      const view: TaskView = {
        id: newId,
        title: title.trim(),
        notes,
        priority,
        dueDate,
        dueTime,
        estimateMinutes,
        recurrenceRule: input.recurrenceRule,
        recurrenceStart: input.recurrenceRule && dueDate,
        projectId,
        parentId: null,
        tags: resolveTags(draft.tags, tags),
        status: "open",
        position: Number.MAX_SAFE_INTEGER,
        createdAt: new Date().toISOString(),
        version: 1,
        pending: true,
        subtasks: [],
      };
      view.subtasks = draft.subtasks.map((subtask, index) => ({
        ...view,
        ...subtask,
        notes: "",
        priority: "none",
        dueDate: null,
        dueTime: null,
        recurrenceRule: null,
        recurrenceStart: null,
        tags: [],
        parentId: newId,
        position: index + 1,
        subtasks: [],
      }));
      change = { type: "create", task: view };
      request = () => ({ type: "create", input });
      lists = [listKey(projectId)];
    } else {
      const from = toDraft(base);
      const values = changedValues(from, draft, editor.lost, tags, editor.restarting);
      if (Object.keys(values.input).length === 0) {
        return succeeded(editor, "save", undefined, base);
      }
      change = { type: "update", id: base.id, values: values.view };
      request = () => ({
        type: "update",
        id: base.id,
        input: { ...values.input, expectedVersion: core.latestVersion(base.id, base.version) },
      });
      lists = [listKey(base.projectId), listKey(draft.projectId || null)];
    }

    // Without a dialog, the input is only in this closure until there is an answer.
    if (!quiet) put(sent);
    core.send({
      change,
      request,
      lists,
      done: (outcome, snapshot) => {
        let held = false;
        if (quiet) {
          if (outcome.status === "ok" && outcome.changed) return quiet.saved();
          held = !!quiet.holds?.();
          quiet.failed();
        }
        finish({ ...editor, held }, "save", outcome, snapshot?.meta.tags);
      },
      // The dialog waits with the input. Close it if nothing was typed since.
      late: (outcome) => {
        if (outcome.status !== "ok" || (!base && !outcome.changed)) return;
        const waiting = latest.current.find((other) => other.key === editor.key);
        if (quiet && waiting && !waiting.saving && !isChanged(editor.draft, waiting.draft)) {
          remove(editor);
          return quiet.saved();
        }
        if (waiting && !waiting.saving) {
          // With newer input it stays, but what it said about the save is over.
          if (isChanged(editor.draft, waiting.draft)) put({ ...waiting, failure: undefined });
          else finished(editor, outcome.item as TaskView);
        }
        const { title } = outcome.item as TaskView;
        if (base) return core.undoable(t("notice.saved", { title }), outcome.changeId, title);
        core.announce(t("announce.saved", { title }));
      },
    });
  }

  function trash(given: Editor) {
    const base = given.base!;
    // Looked up now, as the row leaves the list at once.
    const editor = given.panel ? { ...given, near: rowsBeside(base.id) ?? given.near } : given;
    put({ ...editor, saving: true, confirming: false, then: undefined, failure: undefined });
    core.send({
      change: { type: "trash", id: base.id },
      request: () => ({
        type: "trash",
        id: base.id,
        input: { expectedVersion: core.latestVersion(base.id, base.version) },
      }),
      lists: [listKey(base.projectId)],
      done: (outcome, snapshot) => finish(editor, "trash", outcome, snapshot?.meta.tags),
      late: (outcome) => {
        if (outcome.status !== "ok") return;
        const waiting = latest.current.find((other) => other.key === editor.key);
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        // What the user typed since would be lost with the dialog.
        if (waiting && isChanged(editor.draft, waiting.draft)) {
          return put({ ...waiting, gone: true, failure: undefined, conflict: undefined });
        }
        succeeded(editor, "trash", outcome.changeId);
      },
    });
  }

  /** As a normal task: its parent, if it had one, may be gone too. */
  function saveAsNew(gone: Editor) {
    const { projects } = core.state().meta;
    const known = projects.some((project) => project.id === gone.draft.projectId);
    const draft = {
      ...gone.draft,
      projectId: known ? gone.draft.projectId : "",
      // The task with the old ones may be in the trash, with their IDs.
      subtasks: gone.draft.subtasks.map((subtask) => ({ ...subtask, id: crypto.randomUUID() })),
    };
    // In the panel, which stays, all of it is input until it is saved.
    const initial = gone.panel ? emptyDraft : gone.initial;
    const newId = crypto.randomUUID();
    save({ ...gone, initial, draft, base: null, newId, gone: false, lost: [] });
  }

  const editor = editors.find(
    (other) => !other.panel && !(other.held && !other.base && other.failure),
  );

  /** Closes the dialog, unless that would lose input. Then it asks. */
  function close() {
    if (!editor) return;
    // While saving, the input is kept until the server has it.
    if (editor.saving || !isUnsaved(editor)) return remove(editor);
    // Never discards: a second Escape goes back to the form.
    put({ ...editor, confirming: !editor.confirming });
  }

  return {
    editor,
    panelEditor,
    asked,
    openPanel,
    closePanel,
    discardPanel,
    leavePanel,
    sync,
    opened,
    follow,
    unsaved: editors.some((other) => other.saving || isUnsaved(other)),
    openTask,
    openNew,
    create,
    showFailed,
    release,
    /** How many failed saves of new tasks wait for their dialog. */
    failures: failedNew.length,
    close,
    put,
    remove,
    save: (editor: Editor) => save(editor),
    trash,
    saveAsNew,
  };
}

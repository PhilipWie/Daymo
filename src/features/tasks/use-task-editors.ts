// The task dialogs and the panel with their input. See `tasks-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { focusFirst, lastResort, titleButton } from "@/components/focus-beside";

import type { Outcome, TaskRequest } from "./api";
import { isUnknown, type Core } from "./core";
import {
  changedValues,
  countsAnew,
  createInput,
  emptyDraft,
  hasAll,
  isChanged,
  isOwnChange,
  pendingTask,
  rebase,
  resolveTags,
  sentDraft,
  settle,
  toDraft,
  type Draft,
  type FieldName,
} from "./draft";
import { fieldOfProblem } from "@/lib/recurrence/repeat";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { asDate, rowId } from "./dates";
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
  /**
   * What was sent without getting an answer, and may have been saved, each with
   * the scope that it was sent for.
   */
  lost: { draft: Draft; scope?: "one" | "all" }[];
  /**
   * For one date of a series, which `base.occurrenceDate` names: whether the
   * input is about that date alone or about all of them.
   */
  scope?: "one" | "all";
  /** Of a series: the date that the lists show. */
  shown?: string;
  /** The date of the editor was one of those, so that it can stop to be one. */
  open?: true;
  /** Whether the date of the editor is completed. */
  done?: boolean;
  /** Its date was completed when it was opened, whatever the series says. */
  over?: true;
  /**
   * The date is a task of its own by now, or no longer one of the series. Apart
   * from `done`, as it stays so when it is opened again.
   */
  detached?: boolean;
  /** Which of the two was last chosen to go to the trash. */
  removes?: "one" | "all";
  /** A new one of the calendar, which can be taken back. */
  undo?: true;
  /** Opened to give it a time, so "More" is open. */
  plan?: true;
  /** Asking which of the two goes to the trash. */
  asking?: boolean;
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

/** A newer version of the task, as the date that the editor is about. */
export function asEdited(base: TaskView, current: TaskView): TaskView {
  if (!base.occurrenceDate || !current.recurrenceRule) return current;
  return asDate(current, base.occurrenceDate);
}

/** The date that an action on only that one names. */
const onlyDate = ({ base }: Editor, scope: Editor["scope"]) =>
  scope === "one" ? { occurrenceDate: base!.occurrenceDate } : {};

export const isUnsaved = (editor: Editor) =>
  isChanged(editor.base ? toDraft(editor.base) : editor.initial, editor.draft);

/** What was lost of what the editor is about now. */
const lostOf = ({ lost, scope }: Editor) =>
  lost.filter((attempt) => attempt.scope === scope).map(({ draft }) => draft);

/**
 * What the page itself last did to a date of a series, completed or open, by
 * `rowId`. For the dates that no list shows.
 */
export type Marks = Record<string, boolean>;

/**
 * The day from which a whole series counts once the editor is saved, or
 * undefined if it goes on counting as before. A date that is no longer one of
 * the series is not one to start from, unless the user typed it: the shown one
 * is, if known.
 */
export function newStart(editor: Editor, known: TagView[] = []): string | null | undefined {
  const { base, draft, scope, shown, detached = !!editor.over } = editor;
  if (!base?.recurrenceRule || scope === "one") return;
  const from = toDraft(base);
  if (!countsAnew(changedValues(from, draft, lostOf(editor), known).input, draft)) return;
  // Also a day that was set back after an attempt with another one.
  const typed = [draft, ...lostOf(editor)].some((other) => other.dueDate !== from.dueDate);
  if (!detached || typed || draft.dueDate !== base.occurrenceDate) return draft.dueDate || null;
  return shown === base.occurrenceDate ? undefined : shown;
}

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

  /** A series is opened as the date that the view is about, else that it shows. */
  function opening(task: TaskView): Editor {
    if (!task.recurrenceRule || !task.dueDate) return editorFor(task, toDraft(task));
    const view = { ...task, occurrenceDate: task.occurrenceDate ?? task.dueDate };
    return {
      ...editorFor(view, toDraft(view)),
      scope: task.occurrenceDate ? "one" : "all",
      ...(task.status === "completed" && { over: true }),
    };
  }

  /** With `plan`, to give it a time, on that day if one is given. */
  function openTask(task: TaskView, tomorrow?: Tomorrow, plan?: { day?: string }) {
    setOpened((all) => ({ ...all, [task.id]: task }));
    const editor = { ...opening(task), tomorrow };
    if (!plan) return show(editor);
    const draft = { ...editor.draft, ...(plan.day && { dueDate: plan.day }) };
    show({ ...editor, draft, plan: true });
  }

  /** Puts the task into the panel, in place of what it has. */
  function fill(task: TaskView) {
    setOpened((all) => ({ ...all, [task.id]: task }));
    const next: Editor = { ...opening(task), panel: true };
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

  /**
   * The editor of a series: whether its date is completed, by the lists and else
   * by what this page did. Only one with nothing at stake moves on to the date
   * that is shown now. Any other stays on its date for good.
   */
  function onDateOf(editor: Editor, found: TaskView, marks: Marks): Editor {
    const base = editor.base!;
    const date = base.occurrenceDate!;
    const shown = found.dueDate!;
    const ended = found.status === "completed";
    const listed = !ended && (shown === date || !!found.dueDates?.includes(date));
    const open = editor.open || listed;
    const clean =
      !holds(editor) && !editor.lost.length && !editor.confirming && !editor.asking;
    if (clean && !ended && !listed && open) {
      const task = { ...found, occurrenceDate: shown };
      const draft = toDraft(task);
      const fresh = { done: false, detached: false, over: undefined, open: true as const };
      return { ...editor, ...fresh, base: task, draft, shown };
    }
    // A date that was listed and is not any more is over. One that this page
    // has completed stays a task of its own, also once it is open again.
    const mark = marks[rowId(base)];
    const left = !listed && (ended || open || !!editor.over);
    const done = !listed && (mark ?? left);
    const detached = !listed && (mark !== undefined || left);
    const same = editor.done === done && editor.detached === detached && editor.shown === shown;
    if (same && !editor.open === !open) return editor;
    return { ...editor, done, detached, shown, ...(open && { open }) };
  }

  /**
   * Editors follow their tasks: those of a series as `onDateOf` says, and a panel
   * with nothing at stake also otherwise, so that saving finds no conflict.
   * `find` gives the task of an editor as the lists have it.
   */
  function sync(find: (editor: Editor) => TaskView | undefined, marks: Marks) {
    const changed = new Map<Editor, Editor>();
    for (const editor of editors) {
      const { base } = editor;
      const found = base && find(editor);
      if (!base || !found || editor.saving) continue;
      let next = editor;
      if (base.occurrenceDate && found.recurrenceRule) next = onDateOf(editor, found, marks);
      if (next.panel && next.base === base && !holds(next) && !next.confirming) {
        const task = asEdited(base, found);
        if (outdated(base, task)) next = { ...next, base: task, draft: toDraft(task) };
      }
      if (next !== editor) changed.set(editor, next);
    }
    if (changed.size) setEditors((all) => all.map((other) => changed.get(other) ?? other));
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
      next = { ...opening(saved), key: editor.key, panel: true };
      // The answer to a save has no subtasks.
      setOpened((all) => {
        const { subtasks } = all[saved.id] ?? saved;
        return { ...all, [saved.id]: { ...saved, subtasks } };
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

  /** With `prefilled`, `input` is where it starts, and no input to lose. */
  function openNew(
    projectId: string | null = null,
    input: Partial<Draft> = {},
    { prefilled = false } = {},
  ) {
    const empty = { ...emptyDraft, projectId: projectId ?? "" };
    const draft = { ...empty, ...input };
    if (draft.dueDate && !draft.dueTime) draft.wholeDay = true;
    show({ ...editorFor(null, prefilled ? draft : empty), draft, ...(prefilled && { undo: true }) });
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
    // An edit overwrites what was there, so it can be taken back, as can what a
    // press on the calendar made. Another new task is there to see.
    if ((editor.base || editor.undo) && changeId) {
      const text = t(editor.base ? "notice.saved" : "notice.created", { title });
      return core.undoable(text, changeId, title);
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
        // Of one date, the answer is the series, and the date is a task of its own.
        const saved =
          intent === "save" && editor.scope !== "one" ? (outcome.item as TaskView) : undefined;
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
          lost: unknown
            ? [...lost, { draft: sentDraft(editor.draft), scope: editor.scope }]
            : lost,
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
  function resend(editor: Editor, given: TaskView, intent: "save" | "trash", known: TagView[]) {
    const { base, scope } = editor;
    // A series may have lost its rule elsewhere: then it is a task like any other.
    const series = !!given.recurrenceRule;
    // Of all dates, the series as the server has it, with the date of the form to
    // name it. Of one date, that date: its own task is not in the answer.
    const current = !base
      ? given
      : series && scope !== "one"
        ? { ...given, occurrenceDate: base.occurrenceDate }
        : asEdited(base, given);
    const from = base && toDraft(base);
    const now = toDraft(current);
    const sent = lostOf(editor);
    const mine = { ...editor.draft, tags: resolveTags(editor.draft.tags, known) };
    if (!from) {
      // A new task has nothing to compare with but what was sent.
      if (isOwnChange(from, sent, now, known)) {
        const next = { ...editor, base: current, lost: [] };
        return intent === "trash" ? trash(next) : save(next, { tags: known });
      }
    } else {
      // What is about all dates is done if the series has it. Not a day: the
      // shown one does not say from where the series counts.
      const dayUnsure = series && sent.some((draft) => draft.dueDate !== from.dueDate);
      if (intent === "save" && scope !== "one" && !dayUnsure && hasAll(from, sent, mine, now, known)) {
        return succeeded(editor, intent, undefined, given);
      }
      // The date of the form need not be the shown one of the series: only an
      // attempt that sent another day can have changed that.
      const seen = { ...now };
      for (const field of ["dueDate", "lastDate"] as const) {
        if (scope === "all" && sent.every((draft) => draft[field] === from[field])) {
          seen[field] = from[field];
        }
      }
      // With all that was ever sent, on the new version.
      if (isOwnChange(from, sent, seen, known)) {
        const next = { ...editor, base: { ...base, version: current.version } };
        return intent === "trash" ? trash(next) : save(next, { tags: known });
      }
    }
    // What the user changed, on top of what the task has now.
    const old = from ?? sent[0] ?? mine;
    const draft = rebase(old, mine, now, sent);
    const lost = editor.lost.map((one) =>
      one.scope === scope ? { ...one, draft: rebase(old, one.draft, now) } : one,
    );
    const plain = base?.occurrenceDate && !series ? { scope: undefined } : {};
    put({ ...editor, ...plain, base: current, draft, lost, conflict: { current, intent } });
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
      // Not for one date: subtasks are of all of them.
      if (!base.parentId && !repeat && given.scope !== "one") subtasks.submit(base);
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
      change = { type: "create", task: pendingTask(input, draft, tags) };
      request = () => ({ type: "create", input });
      lists = [listKey(input.projectId)];
    } else {
      const from = toDraft(base);
      const values = changedValues(from, draft, lostOf(editor), tags);
      if (Object.keys(values.input).length === 0) {
        return succeeded(editor, "save", undefined, base);
      }
      const only = onlyDate(editor, editor.scope);
      const input: typeof values.input & { restartSeries?: true } = { ...values.input };
      const view = { ...values.view };
      if (base.recurrenceRule && editor.scope === "one") {
        // One date has no rule.
        delete input.recurrenceRule;
        delete view.recurrenceRule;
        delete view.recurrenceStart;
      } else if (base.recurrenceRule && countsAnew(input, draft)) {
        // The series counts from the day that the user sees.
        const start = newStart(editor, tags);
        if (start === undefined) {
          delete input.dueDate;
          delete view.dueDate;
        } else {
          // Another day than that of the form keeps the number of days.
          if (start && input.lastDate && draft.dueDate) {
            const days = daysBetween(draft.dueDate, input.lastDate);
            input.lastDate = view.lastDate = addDays(start, days);
          }
          input.dueDate = view.dueDate = start;
          input.restartSeries = true;
        }
      }
      change = { type: "update", id: base.id, values: view, ...only };
      request = () => ({
        type: "update",
        id: base.id,
        input: {
          ...input,
          ...only,
          expectedVersion: core.latestVersion(base.id, base.version),
        },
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
    const only = onlyDate(editor, editor.removes ?? editor.scope);
    const busy = { saving: true, confirming: false, asking: false };
    put({ ...editor, ...busy, then: undefined, failure: undefined });
    core.send({
      change: { type: "trash", id: base.id, ...only },
      request: () => ({
        type: "trash",
        id: base.id,
        input: { ...only, expectedVersion: core.latestVersion(base.id, base.version) },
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

// The form of a time block with its input. See `planning-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { isUnknown, type Failure } from "@/lib/request";

import type { Outcome } from "./api";
import {
  blockDraft,
  blockTimes,
  checkBlock,
  newBlockDraft,
  sameDraft,
  type BlockDraft,
  type BlockField,
  type PlanAt,
} from "./draft";
import type { BlockChange, BlockInput, BlockRequest, BlockTimes, PlanBlock, PlanTask } from "./types";

export type Intent = "save" | "remove";

export type Command = {
  change: BlockChange;
  /** The task of the block. */
  taskId: string;
  /** Called when it is its turn. */
  request: () => BlockRequest;
  done: (outcome: Outcome) => void;
  /** An answer that arrived after all. */
  late: (outcome: Outcome) => void;
};

/** What the editor needs of the provider. */
export type Core = {
  send: (command: Command) => void;
  nextKey: () => number;
  latestVersion: (id: string, seen: number) => number;
  announce: (text: string) => void;
  undoable: (text: string, changeId: string | null, title: string) => void;
  /** An error outside the dialog, about the block `id`. */
  report: (text: string, id: string) => void;
  explain: (outcome: Outcome | Failure | { status: "not_found" }, title: string) => string;
  /** A dialog that comes back is not covered by older errors. */
  hush: () => void;
};

export type BlockEditor = {
  key: number;
  /** The place among all dialogs, lowest first, see `useDialogTurn`. */
  rank: number;
  /** The ID that a new block gets, so that sending it again creates no second one. */
  newId: string;
  task: PlanTask;
  /** The block as the user last saw it, or null for a new one. */
  base: PlanBlock | null;
  initial: BlockDraft;
  draft: BlockDraft;
  /** Of the user. */
  timeZone: string;
  /** Not from the dialog of the task itself. */
  offersTask: boolean;
  /** Completes the task of the block, or opens it again. */
  toggle?: () => void;
  errors: Partial<Record<BlockField, string>>;
  saving: boolean;
  confirming: boolean;
  /** What was sent without getting an answer, and may have been saved. */
  lost: BlockDraft[];
  /** An earlier attempt had already created the new block. */
  found?: boolean;
  /** The block was removed elsewhere. */
  gone?: boolean;
  failure?: string;
  signedOut?: boolean;
  conflict?: { current: BlockTimes; intent: Intent };
};

const startOf = (editor: BlockEditor) =>
  editor.base && !editor.gone ? blockDraft(editor.base, editor.timeZone) : editor.initial;

export const isUnsaved = (editor: BlockEditor) => !sameDraft(startOf(editor), editor.draft);

/** The field of the form for a field that the server names. */
const formFields: Record<string, BlockField> = { start: "time", end: "minutes", minutes: "minutes" };

export function useBlockEditor(core: Core) {
  const t = useTranslations("Planning");
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<BlockEditor[]>([]);
  // For answers that arrive late, when the dialogs may have changed.
  const latest = useRef(editors);
  useEffect(() => {
    latest.current = editors;
  }, [editors]);
  // A double click comes before the dialog shows that it is saving.
  const [sending] = useState(() => new Set<number>());
  // What was saved or removed last, for where the focus goes.
  const last = useRef<{ key: number; blockId: string; intent: Intent }>(undefined);
  // Changes that made new blocks and whose answer arrived after all, for undo.
  const [created] = useState(() => new Map<string, string>());

  /** Updates the editor, or has it wait again if it was closed while saving. */
  function put(next: BlockEditor) {
    if (!latest.current.some((other) => other.key === next.key)) core.hush();
    const rank = core.nextKey();
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => (other.key === next.key ? { ...next, rank: other.rank } : other))
        : [...all, { ...next, rank }],
    );
  }
  const remove = ({ key }: BlockEditor) =>
    setEditors((all) => all.filter((other) => other.key !== key));

  function open(
    task: PlanTask,
    base: PlanBlock | null,
    timeZone: string,
    draft: BlockDraft,
    offersTask: boolean,
    toggle?: () => void,
  ) {
    const key = core.nextKey();
    const editor: BlockEditor = {
      key,
      // Opened by the user, so before any that wait, also of other parts.
      rank: -key,
      newId: crypto.randomUUID(),
      task,
      base,
      initial: draft,
      draft,
      timeZone,
      offersTask,
      toggle,
      errors: {},
      saving: false,
      confirming: false,
      lost: [],
    };
    setEditors((all) => [editor, ...all]);
  }
  const openNew = (task: PlanTask, timeZone: string, at?: PlanAt) =>
    open(task, null, timeZone, newBlockDraft(task.estimateMinutes, timeZone, at), false);
  const openBlock = (
    block: PlanBlock,
    timeZone: string,
    offersTask = false,
    toggle?: () => void,
  ) =>
    open(
      { id: block.taskId, title: block.title },
      block,
      timeZone,
      blockDraft(block, timeZone),
      offersTask,
      toggle,
    );

  /** `planned` says that the block is new, whatever the editor knows by now. */
  function succeeded(
    editor: BlockEditor,
    intent: Intent,
    changeId: string | null,
    planned = !editor.base || editor.gone,
  ) {
    const blockId = editor.base && !editor.gone ? editor.base.id : editor.newId;
    last.current = { key: editor.key, blockId, intent };
    remove(editor);
    const { title } = editor.task;
    const key = intent === "remove" ? "removed" : planned ? "planned" : "saved";
    if (changeId) return core.undoable(t(`notice.${key}`, { title }), changeId, title);
    core.announce(t(`notice.${key}`, { title }));
  }

  /** The block is not there any more. */
  function vanished(editor: BlockEditor, intent: Intent) {
    // Nothing left to lose: the user wanted it gone, or had not typed anything.
    if (intent === "remove" || !isUnsaved(editor)) {
      remove(editor);
      return core.report(t("notice.gone", { title: editor.task.title }), editor.base!.id);
    }
    put({ ...editor, conflict: undefined, gone: true });
  }

  /** What an answer means for the editor. `editor` is as it was when it was sent. */
  function finish(editor: BlockEditor, intent: Intent, outcome: Outcome) {
    const kept = { ...editor, saving: false, confirming: false, failure: undefined };
    switch (outcome.status) {
      case "ok":
        // A new block that the server already had, from an attempt without answer.
        if ((!editor.base || editor.gone) && !outcome.changed) {
          return resend({ ...kept, found: true }, outcome.item, intent);
        }
        return succeeded(editor, intent, outcome.changeId);
      case "conflict":
        return resend(kept, outcome.current, intent);
      case "not_found":
        // For a new block: a lost attempt made it, and it was removed since.
        if (!editor.base || editor.gone) {
          return put({
            ...kept,
            newId: crypto.randomUUID(),
            lost: [],
            failure: core.explain(outcome, editor.task.title),
          });
        }
        return vanished(kept, intent);
      default: {
        const errors: BlockEditor["errors"] = {};
        let failure = core.explain(outcome, editor.task.title);
        if (outcome.status === "invalid") {
          const { reason } = outcome;
          if (reason === "task_not_found" || reason === "task_completed") {
            failure = t(`error.${reason}`);
          } else {
            for (const field of outcome.fields) {
              const name = formFields[field];
              if (!name) continue;
              errors[name] = t(reason === "block_too_long" ? "error.block_too_long" : "error.rejected");
            }
          }
        }
        put({
          ...kept,
          errors,
          lost: isUnknown(outcome) && intent === "save" ? [...editor.lost, editor.draft] : editor.lost,
          failure,
          signedOut: outcome.status === "signed_out",
        });
      }
    }
  }

  /**
   * The block is not as the dialog expected. If only this page's own lost
   * attempts changed it, or nothing that the user sees, carry on, else ask.
   */
  function resend(editor: BlockEditor, current: BlockTimes, intent: Intent) {
    const { base, gone, lost, timeZone } = editor;
    const block: PlanBlock = { ...current, title: editor.task.title };
    const next: BlockEditor = { ...editor, base: block, gone: false, lost: [] };
    const now = blockDraft(current, timeZone);
    const before = base && !gone ? base : null;
    const own =
      (before?.startsAt === current.startsAt && before.endsAt === current.endsAt) ||
      lost.some((sent) => sameDraft(sent, now));
    // The draft is what the user wants, all of it.
    if (own) return run(next, intent);
    // What the user changed, on top of what is there now.
    const from = before ? blockDraft(before, timeZone) : (lost[0] ?? editor.draft);
    const draft = { ...now };
    for (const field of ["day", "time", "minutes"] as const) {
      if (editor.draft[field] !== from[field]) draft[field] = editor.draft[field];
    }
    put({ ...next, draft, conflict: { current, intent } });
  }

  /** Drops the input for what is there now. */
  function takeOver(editor: BlockEditor) {
    const draft = blockDraft(editor.base!, editor.timeZone);
    put({ ...editor, draft, errors: {}, conflict: undefined, failure: undefined });
  }

  /** Sends one change of an editor. A second one while it is on its way is dropped. */
  function send(editor: BlockEditor, intent: Intent, change: BlockChange, request: () => BlockRequest) {
    sending.add(editor.key);
    put({ ...editor, saving: true, confirming: false, failure: undefined, conflict: undefined, errors: {} });
    core.send({
      change,
      taskId: editor.task.id,
      request,
      done: (outcome) => {
        sending.delete(editor.key);
        finish(editor, intent, outcome);
      },
      // The dialog waits with the input. Close it if nothing was typed since.
      late: (outcome) => {
        if (outcome.status !== "ok" || !outcome.changed) return;
        if (change.type === "create" && outcome.changeId) created.set(change.id, outcome.changeId);
        const waiting = latest.current.find((other) => other.key === editor.key);
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        if (waiting && !sameDraft(editor.draft, waiting.draft)) {
          const gone = intent === "remove" || waiting.gone;
          return put({ ...waiting, gone, failure: undefined, conflict: undefined });
        }
        succeeded(editor, intent, outcome.changeId);
      },
    });
  }

  function save(editor: BlockEditor) {
    if (sending.has(editor.key)) return;
    const { draft, timeZone, task, gone } = editor;
    const wrong = checkBlock(draft);
    if (wrong.length > 0) {
      const errors = Object.fromEntries(wrong.map((field) => [field, t(`error.${field}`)]));
      return put({ ...editor, errors, failure: undefined, confirming: false });
    }
    const base = gone ? null : editor.base;
    const times = blockTimes(draft, timeZone, base)!;
    const start = `${draft.day}T${draft.time}`;
    const minutes = Number(draft.minutes);
    const shown = { taskId: task.id, title: task.title, ...times };
    if (!base) {
      const id = editor.newId;
      const input = { id, taskId: task.id, start, minutes, timeZone };
      return send(editor, "save", { type: "create", id, ...shown }, () => ({ type: "create", input }));
    }
    // Only what was changed, so that the rest stays as it is on the server.
    const before = blockDraft(base, timeZone);
    const input: BlockInput = {
      ...((draft.day !== before.day || draft.time !== before.time) && { start, timeZone }),
      ...(minutes !== Number(before.minutes) && { minutes }),
    };
    // Nothing to send, for example because a lost attempt had saved all of it.
    if (Object.keys(input).length === 0) {
      return succeeded(editor, "save", created.get(base.id) ?? null, editor.found);
    }
    send(editor, "save", { type: "update", id: base.id, ...shown }, () => ({
      type: "update",
      id: base.id,
      input: { ...input, expectedVersion: core.latestVersion(base.id, base.version) },
    }));
  }

  /** Without a question: undoing brings it back. */
  function unplan(editor: BlockEditor) {
    if (sending.has(editor.key)) return;
    const { id, version } = editor.base!;
    send(editor, "remove", { type: "remove", id }, () => ({
      type: "remove",
      id,
      input: { expectedVersion: core.latestVersion(id, version) },
    }));
  }

  function run(editor: BlockEditor, intent: Intent) {
    if (intent === "save") save(editor);
    else unplan(editor);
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

  return {
    editor,
    unsaved: editors.some((other) => other.saving || isUnsaved(other)),
    openNew,
    openBlock,
    /** The editor as it is now, for after a wait. */
    find: (key: number) => latest.current.find((other) => other.key === key),
    done: () => last.current,
    put,
    save,
    unplan,
    run,
    takeOver,
    close,
    /** Closes without asking, for "discard". */
    remove,
  };
}

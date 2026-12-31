// The dialog of an event with its input. See `calendar-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { isUnknown } from "@/lib/request";

import type { EventRequest, Outcome } from "./api";
import {
  changeInput,
  checkDraft,
  draftOf,
  isChanged,
  newDraft,
  rebase,
  sentDraft,
  viewOf,
  type EventDraft,
  type FieldName,
  type NewAt,
} from "./draft";
import type { Change } from "./state";
import type { EventView } from "./types";

export type Command = {
  change: Change;
  /** Called when it is its turn. */
  request: () => EventRequest;
  done: (outcome: Outcome) => void;
  /** An answer that arrived after all. */
  late: (outcome: Outcome) => void;
};

/** What the editor needs of the provider. */
export type Core = {
  send: (command: Command) => void;
  nextKey: () => number;
  latestVersion: (id: string, seen: number) => number;
  /** Of the user. */
  timeZone: () => string;
  announce: (text: string) => void;
  undoable: (text: string, changeId: string | null, title: string) => void;
  /** An error outside the dialog, about the event `id`. */
  report: (text: string, id: string) => void;
  explain: (outcome: Outcome, title: string) => string;
  /** A dialog that comes back is not covered by older errors. */
  hush: () => void;
};

export type EventEditor = {
  key: number;
  /** The place among all dialogs, lowest first, see `useDialogTurn`. */
  rank: number;
  /** The ID that a new event gets, so that sending it again creates no second one. */
  newId: string;
  /** The event as the user last saw it, or `null` for a new one. */
  base: EventView | null;
  /** What a new event started with. */
  initial: EventDraft;
  draft: EventDraft;
  /** Of the user. The dialog shows `draft.timeZone` if it is another one. */
  userZone: string;
  errors: Partial<Record<FieldName, string>>;
  saving: boolean;
  /** Asking whether to discard the input. */
  confirming: boolean;
  /** What was sent without getting an answer, and may have been saved. */
  lost: EventDraft[];
  /** The event was moved to the trash elsewhere. */
  gone?: boolean;
  /** Why the last attempt did not work. */
  failure?: string;
  /** It failed because the session has ended. */
  signedOut?: boolean;
  /** The event was changed elsewhere, and this is what the user wanted to do. */
  conflict?: { current: EventView; intent: "save" | "trash" };
};

const startOf = (editor: EventEditor) =>
  editor.base ? draftOf(editor.base, editor.userZone) : editor.initial;

export const isUnsaved = (editor: EventEditor) => isChanged(startOf(editor), editor.draft);

/** The field of the form for a field that the server names. */
const formFields: Record<string, FieldName> = {
  title: "title",
  notes: "notes",
  start: "startTime",
  startDate: "startDate",
  end: "endTime",
  endDate: "endDate",
};

export function useEventEditor(core: Core) {
  const t = useTranslations("Calendar");
  // The first one is shown. Others wait, for example after a failed save.
  const [editors, setEditors] = useState<EventEditor[]>([]);
  // For answers that arrive late, when the dialogs may have changed.
  const latest = useRef(editors);
  useEffect(() => {
    latest.current = editors;
  }, [editors]);
  // A double click comes before the dialog shows that it is saving.
  const [sending] = useState(() => new Set<number>());
  // The last dialog that closed because its event was saved or deleted.
  const done = useRef<{ key: number; id: string }>(null);

  /** Updates the editor, or has it wait again if it was closed while saving. */
  function put(next: EventEditor) {
    if (!latest.current.some((other) => other.key === next.key)) core.hush();
    // One that comes back waits for the dialogs that are open by then.
    const rank = core.nextKey();
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => (other.key === next.key ? { ...next, rank: other.rank } : other))
        : [...all, { ...next, rank }],
    );
  }
  const remove = ({ key }: EventEditor) =>
    setEditors((all) => all.filter((other) => other.key !== key));

  function open(base: EventView | null, draft: EventDraft, userZone: string) {
    const key = core.nextKey();
    const editor: EventEditor = {
      key,
      // Opened by the user, so before any that wait.
      rank: -key,
      newId: crypto.randomUUID(),
      base,
      initial: draft,
      draft,
      userZone,
      errors: {},
      saving: false,
      confirming: false,
      lost: [],
    };
    // Before any that still wait, which are kept.
    setEditors((all) => [editor, ...all]);
  }
  function openEvent(event: EventView) {
    const zone = core.timeZone();
    open(event, draftOf(event, zone), zone);
  }
  function openNew(at: NewAt = "now") {
    const zone = core.timeZone();
    open(null, newDraft(at, zone), zone);
  }

  function succeeded(editor: EventEditor, intent: "save" | "trash", changeId: string | null) {
    remove(editor);
    done.current = { key: editor.key, id: editor.base?.id ?? editor.newId };
    const title = (intent === "trash" ? editor.base!.title : editor.draft.title).trim();
    const key = intent === "trash" ? "trashed" : editor.base ? "saved" : "created";
    if (changeId) return core.undoable(t(`notice.${key}`, { title }), changeId, title);
    core.announce(t(`notice.${key}`, { title }));
  }

  /** What an answer means for the editor. `editor` is as it was when it was sent. */
  function finish(editor: EventEditor, intent: "save" | "trash", outcome: Outcome) {
    const { base } = editor;
    const kept = { ...editor, saving: false, confirming: false, failure: undefined };
    const title = base?.title ?? editor.draft.title.trim();

    switch (outcome.status) {
      case "ok":
        // A new event that the server already had, from an attempt without answer.
        if (!base && !outcome.changed && intent === "save") {
          return resend(kept, outcome.item, intent);
        }
        return succeeded(editor, intent, outcome.changeId);
      case "conflict":
        return resend(kept, outcome.current, intent);
      case "not_found": {
        // Nothing left to lose: the user wanted it gone, or had not typed anything.
        if (intent === "trash" || !isUnsaved(editor)) {
          remove(editor);
          return core.report(core.explain(outcome, title), base?.id ?? editor.newId);
        }
        return put({ ...kept, conflict: undefined, gone: true });
      }
      default: {
        const errors: EventEditor["errors"] = {};
        if (outcome.status === "invalid") {
          const problem = outcome.reason === "end_before_start" ? "endBeforeStart" : undefined;
          for (const field of outcome.fields) {
            const name = formFields[field];
            if (name) errors[name] = t(`error.${problem ?? "rejected"}`);
          }
        }
        const unknown = isUnknown(outcome) && intent === "save";
        return put({
          ...kept,
          errors,
          lost: unknown ? [...editor.lost, sentDraft(editor.draft)] : editor.lost,
          failure: core.explain(outcome, title),
          signedOut: outcome.status === "signed_out",
        });
      }
    }
  }

  /**
   * The event is not as the dialog expected. If only this page's own lost
   * attempts changed it, or nothing that the user sees, carry on, else ask.
   */
  function resend(editor: EventEditor, current: EventView, intent: "save" | "trash") {
    const { base, lost, userZone } = editor;
    const from = base && draftOf(base, userZone);
    const now = draftOf(current, userZone);
    const next = { ...editor, base: current, lost: [] };
    const sameInstants =
      base && base.startsAt === current.startsAt && base.endsAt === current.endsAt;
    const own =
      (from && sameInstants && !isChanged(from, now)) || lost.some((sent) => !isChanged(sent, now));
    // The draft is what the user wants, all of it.
    if (own) return intent === "trash" ? trash(next) : save(next);
    // What the user changed, on top of what is there now.
    const draft = rebase(from ?? lost[0] ?? editor.draft, editor.draft, now);
    put({ ...next, draft, conflict: { current, intent } });
  }

  /** Drops the input for what is there now. */
  function takeOver(editor: EventEditor) {
    const { current } = editor.conflict!;
    const draft = draftOf(current, editor.userZone);
    put({ ...editor, base: current, draft, errors: {}, conflict: undefined, failure: undefined });
  }

  /** Sends one change of an editor. A second one while it is on its way is dropped. */
  function send(
    editor: EventEditor,
    intent: "save" | "trash",
    change: Change,
    request: () => EventRequest,
  ) {
    sending.add(editor.key);
    put({ ...editor, saving: true, confirming: false, failure: undefined, errors: {} });
    core.send({
      change,
      request,
      done: (outcome) => {
        sending.delete(editor.key);
        finish(editor, intent, outcome);
      },
      // The dialog waits with the input. Close it if nothing was typed since.
      late: (outcome) => {
        if (outcome.status !== "ok" || (!editor.base && !outcome.changed)) return;
        const waiting = latest.current.find((other) => other.key === editor.key);
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        if (waiting && isChanged(editor.draft, waiting.draft)) {
          const gone = intent === "trash" || waiting.gone;
          return put({ ...waiting, gone, failure: undefined, conflict: undefined });
        }
        succeeded(editor, intent, outcome.changeId);
      },
    });
  }

  function save(editor: EventEditor) {
    if (sending.has(editor.key)) return;
    const { base, draft, userZone, newId } = editor;
    const problems = checkDraft(draft, base, userZone);
    const names = Object.keys(problems) as FieldName[];
    if (names.length > 0) {
      const errors = Object.fromEntries(names.map((name) => [name, t(`error.${problems[name]!}`)]));
      return put({ ...editor, errors, failure: undefined, confirming: false });
    }
    if (!base) {
      const input = { ...changeInput(null, draft), id: newId };
      const change: Change = { type: "create", event: viewOf(input, null, newId, userZone) };
      return send(editor, "save", change, () => ({ type: "create", input }));
    }
    const input = changeInput(draftOf(base, userZone), draft, editor.lost);
    // Nothing to send, for example because a lost attempt had saved all of it.
    if (Object.keys(input).length === 0) return succeeded(editor, "save", null);
    const change: Change = { type: "update", event: viewOf(input, base, base.id, userZone) };
    send(editor, "save", change, () => ({
      type: "update",
      id: base.id,
      input: { ...input, expectedVersion: core.latestVersion(base.id, base.version) },
    }));
  }

  function trash(editor: EventEditor) {
    if (sending.has(editor.key)) return;
    const base = editor.base!;
    send(editor, "trash", { type: "trash", id: base.id }, () => ({
      type: "trash",
      id: base.id,
      input: { expectedVersion: core.latestVersion(base.id, base.version) },
    }));
  }

  /** For an event that is gone. */
  function saveAsNew(editor: EventEditor) {
    save({ ...editor, base: null, newId: crypto.randomUUID(), gone: false, lost: [] });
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
    /** The dialog that closed because its event was saved or deleted. */
    done: () => done.current,
    unsaved: editors.some((other) => other.saving || isUnsaved(other)),
    openNew,
    openEvent,
    put,
    save,
    trash,
    takeOver,
    saveAsNew,
    close,
    /** Closes without asking, for "discard". */
    remove,
  };
}

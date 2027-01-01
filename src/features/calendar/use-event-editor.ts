// The dialog of an event with its input. See `calendar-provider.tsx`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import type { PlainDate } from "@/lib/format";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { fieldOfProblem, ruleOf } from "@/lib/recurrence/repeat";
import type { RuleProblem } from "@/lib/recurrence/rule";

import { isUnknown } from "@/lib/request";

import type { EventRequest, Outcome } from "./api";
import {
  changeInput,
  checkDraft,
  draftOf,
  isChanged,
  isDay,
  newDraft,
  rebase,
  sentDraft,
  switchDraft,
  viewOf,
  type EventDraft,
  type FieldName,
  type NewAt,
  type Problem,
} from "./draft";
import type { Change } from "./state";
import { newIds, selectKind, taskChanged, type TaskEntry } from "./task-entry";
import { eventKey, type EventInput, type EventView } from "./types";

/** Which of the two an occurrence of a series stands for. */
export type Scope = "one" | "series";
/** `cancel` removes one occurrence, `reset` has it follow its series again. */
export type Intent = "save" | "trash" | "cancel" | "reset";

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
  /**
   * The event as the user last saw it, or `null` for a new one. Of an occurrence
   * it is the target of `scope`: the occurrence or the series.
   */
  base: EventView | null;
  /** Set together with `series` and `scope`, for an occurrence of a series. */
  occurrence?: EventView;
  series?: EventView;
  scope?: Scope;
  /** The draft of the other scope, to bring back its day and rule. */
  other?: EventDraft;
  /** A typed day or rule is only in `other`. */
  dropped?: boolean;
  /** Text typed for the other scope is what this one has already. */
  typed?: boolean;
  /** Asking before deleting an occurrence, or before a reset that loses input. */
  asking?: "delete" | "reset";
  /** Changed occurrences that saving the series would remove. Asking about them. */
  dates?: PlainDate[];
  /** Of a new entry that is or was a task. */
  task?: TaskEntry;
  /** What a late answer said was saved, while the form of a new entry stayed open. */
  savedLate?: { event?: true; task?: true };
  /** What a new event started with. */
  initial: EventDraft;
  draft: EventDraft;
  /** Of the user. The dialog shows `draft.timeZone` if it is another one. */
  userZone: string;
  errors: Partial<Record<FieldName | "minutes" | "projectId", string>>;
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
  conflict?: { current: EventView; intent: Intent };
};

const startOf = (editor: EventEditor) =>
  editor.base ? draftOf(editor.base, editor.userZone) : editor.initial;

export const isUnsaved = (editor: EventEditor) =>
  !!editor.dropped ||
  !!editor.typed ||
  (!!editor.task && taskChanged(editor.task)) ||
  isChanged(startOf(editor), editor.draft);

/** What an action is about, and what a conflict compares. */
const targetOf = (editor: EventEditor, intent: Intent): EventView | null => {
  if (intent === "cancel" || intent === "reset") return editor.occurrence!;
  return intent === "trash" ? (editor.series ?? editor.base) : editor.base;
};

/** What the answer to a new task says, from either of the two routes. */
export type TaskAnswer = { status: string; changed?: boolean; changeId?: string | null; reason?: string };

/** Sends a task, and hands each answer on. */
export type Transmit = (
  done: (answer: TaskAnswer) => void,
  late: (answer: TaskAnswer) => void,
) => void;

/** The field of the form for a field that the server names. */
const formFields: Record<string, FieldName> = {
  title: "title",
  notes: "notes",
  start: "startTime",
  startDate: "startDate",
  end: "endTime",
  endDate: "endDate",
  recurrenceRule: "repeat",
};

export function useEventEditor(core: Core) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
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
  const done = useRef<{ key: number; id: string; event: string }>(null);

  /** Updates the editor, or has it wait again if it was closed while saving. */
  function put(next: EventEditor) {
    if (!latest.current.some((other) => other.key === next.key)) core.hush();
    // One that comes back waits for the dialogs that are open by then.
    const rank = core.nextKey();
    setEditors((all) =>
      all.some((other) => other.key === next.key)
        ? all.map((other) => {
            if (other.key !== next.key) return other;
            // Also what arrived after `next` was taken, for example while it was sent.
            const savedLate = { ...other.savedLate, ...next.savedLate };
            return { ...next, rank: other.rank, savedLate };
          })
        : [...all, { ...next, rank }],
    );
  }
  const remove = ({ key }: EventEditor) =>
    setEditors((all) => all.filter((other) => other.key !== key));

  function open(
    base: EventView | null,
    draft: EventDraft,
    userZone: string,
    more?: Partial<Pick<EventEditor, "occurrence" | "series" | "scope" | "draft" | "dates">>,
  ) {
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
      ...more,
    };
    // Before any that still wait, which are kept.
    setEditors((all) => [editor, ...all]);
  }
  function openEvent(event: EventView, series?: EventView) {
    // Without its series, a change would hit all occurrences.
    if (event.occurrenceDate && !series) return;
    const zone = core.timeZone();
    const more = series && { occurrence: event, series, scope: "one" as const };
    open(event, draftOf(event, zone), zone, more);
  }
  function openNew(at: NewAt = "now") {
    const zone = core.timeZone();
    open(null, newDraft(at, zone), zone);
  }

  /** With the offer to undo, if the answer brought a change. */
  function notify(text: string, changeId: string | null | undefined, title: string) {
    if (changeId) return core.undoable(text, changeId, title);
    core.announce(text);
  }

  function succeeded(editor: EventEditor, intent: Intent, changeId: string | null) {
    remove(editor);
    const id = editor.base?.id ?? editor.newId;
    const event = eventKey(editor.occurrence ?? { id, occurrenceDate: null });
    done.current = { key: editor.key, id, event };
    const named = intent === "save" ? editor.draft : targetOf(editor, intent)!;
    const title = named.title.trim();
    const keys = { trash: "trashed", cancel: "cancelled", reset: "reset" } as const;
    const key = intent !== "save" ? keys[intent] : editor.base ? "saved" : "created";
    notify(t(`notice.${key}`, { title }), changeId, title);
  }

  /** The event or occurrence is not there any more. */
  function vanished(editor: EventEditor, intent: Intent, outcome: Outcome) {
    // Nothing left to lose: the user wanted it gone, or had not typed anything.
    if (intent !== "save" || !isUnsaved(editor)) {
      remove(editor);
      const title = editor.base?.title ?? editor.draft.title.trim();
      return core.report(core.explain(outcome, title), editor.base?.id ?? editor.newId);
    }
    put({ ...editor, conflict: undefined, gone: true });
  }

  /** Where a refusal is shown in the form. */
  function errorsOf(editor: EventEditor, outcome: Outcome): EventEditor["errors"] {
    const errors: EventEditor["errors"] = {};
    if (outcome.status !== "invalid") return errors;
    const { reason, fields, problem } = outcome;
    const ruleField = editor.draft.repeat.mode === "custom" ? "until" : "repeat";
    if (reason === "recurrence_ends_before_start") {
      errors[ruleField] = t("error.ruleEndsBeforeStart");
      return errors;
    }
    for (const field of fields) {
      const name = formFields[field];
      if (!name) continue;
      if (name === "repeat" && problem) {
        errors[fieldOfProblem(problem)] = tasks(`error.rule.${problem}`);
      } else if (reason === "series_too_long") {
        errors[name] = t("error.seriesTooLong");
      } else {
        errors[name] = t(reason === "end_before_start" ? "error.endBeforeStart" : "error.rejected");
      }
    }
    return errors;
  }

  /** What an answer means for the editor. `editor` is as it was when it was sent. */
  function finish(editor: EventEditor, intent: Intent, outcome: Outcome) {
    const { base } = editor;
    const kept = {
      ...editor,
      saving: false,
      confirming: false,
      asking: undefined,
      dates: undefined,
      failure: undefined,
    };
    const title = base?.title ?? editor.draft.title.trim();

    switch (outcome.status) {
      case "ok":
        // A new event that the server already had, from an attempt without answer.
        if (!base && !outcome.changed && intent === "save") {
          return resend(kept, { current: outcome.item }, intent);
        }
        return succeeded(editor, intent, outcome.changeId);
      case "conflict":
        return resend(kept, outcome, intent);
      case "not_found":
        return vanished(kept, intent, outcome);
      default: {
        if (outcome.status === "invalid" && outcome.reason === "exceptions_without_occurrence") {
          return put({ ...kept, conflict: undefined, dates: outcome.dates ?? [] });
        }
        const unknown = isUnknown(outcome) && intent === "save";
        return put({
          ...kept,
          errors: errorsOf(editor, outcome),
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
  function resend(
    editor: EventEditor,
    found: { current: EventView; occurrence?: EventView | null },
    intent: Intent,
  ) {
    const { current, occurrence } = found;
    const { base, lost, userZone } = editor;
    let next: EventEditor = { ...editor, base: current, lost: [] };
    if (editor.occurrence) {
      const gone: Outcome = { status: "not_found" };
      if (!current.recurrenceRule) {
        // Not a series any more. There is no occurrence to act on.
        if (intent === "cancel" || intent === "reset") {
          remove(editor);
          const title = editor.base!.title;
          return core.report(t("notice.notRepeating", { title }), current.id);
        }
        const single = { occurrence: undefined, series: undefined, scope: undefined };
        next = { ...next, ...single, other: undefined, dropped: false, typed: false };
      } else {
        if (occurrence === null) return vanished(editor, intent, gone);
        const one = occurrence ?? editor.occurrence;
        const scoped = editor.scope === "one" ? one : current;
        next = { ...next, base: scoped, occurrence: one, series: current };
        if (editor.other) {
          // Only what was typed for the other target stays of its draft, too.
          const [was, is] =
            editor.scope === "one" ? [editor.series!, current] : [editor.occurrence, one];
          const other = rebase(draftOf(was, userZone), editor.other, draftOf(is, userZone));
          next = { ...next, other };
        }
      }
    }
    const before = base && targetOf(editor, intent);
    const after = targetOf(next, intent)!;
    const from = before && draftOf(before, userZone);
    const now = draftOf(after, userZone);
    const sameInstants =
      before && before.startsAt === after.startsAt && before.endsAt === after.endsAt;
    const own =
      (from && sameInstants && !isChanged(from, now)) || lost.some((sent) => !isChanged(sent, now));
    // The draft is what the user wants, all of it.
    if (own) return run(next, intent);
    // What the user changed, on top of what is there now.
    const draft = rebase(
      base ? draftOf(base, userZone) : (lost[0] ?? editor.draft),
      editor.draft,
      draftOf(next.base!, userZone),
    );
    put({ ...next, draft, conflict: { current: after, intent } });
  }

  /** Drops the input for what is there now. */
  function takeOver(editor: EventEditor) {
    const draft = draftOf(editor.base!, editor.userZone);
    const reset = { errors: {}, conflict: undefined, failure: undefined };
    put({ ...editor, draft, ...reset, other: undefined, dropped: false, typed: false });
  }

  /** Between one occurrence and its series. What was typed stays. */
  function setScope(editor: EventEditor, scope: Scope) {
    if (sending.has(editor.key) || editor.scope === scope) return;
    const { userZone, other } = editor;
    const base = scope === "one" ? editor.occurrence! : editor.series!;
    const to = draftOf(base, userZone);
    const switched = switchDraft(startOf(editor), editor.draft, to);
    let { draft } = switched;
    // Text that was typed here before and is as it was left, also if the other
    // target happens to have the same.
    for (const field of ["title", "notes"] as const) {
      if (other?.[field] === editor.draft[field]) draft = { ...draft, [field]: other[field] };
    }
    // The day and the rule that were typed here before.
    if (other && other.startDate !== to.startDate) {
      // A day that was cleared or half typed comes back as it is.
      let { endDate } = other;
      if (isDay(other.startDate)) {
        const span = daysBetween(draft.startDate, draft.endDate);
        endDate = addDays(other.startDate, span) ?? other.endDate;
      }
      const sameTimes = other.allDay === draft.allDay && other.startTime === draft.startTime;
      // With the start before it was cleared, to keep the length.
      const movedFrom = sameTimes ? other.movedFrom : undefined;
      draft = { ...draft, startDate: other.startDate, endDate, movedFrom };
    }
    if (other && ruleOf(other.repeat) !== ruleOf(to.repeat)) {
      draft = { ...draft, repeat: other.repeat };
    }
    const before = startOf(editor);
    const typed =
      !isChanged(to, draft) &&
      (editor.draft.title !== before.title || editor.draft.notes !== before.notes);
    put({
      ...editor,
      scope,
      base,
      draft,
      other: editor.draft,
      dropped: switched.dropped,
      typed,
      errors: {},
      failure: undefined,
      conflict: undefined,
      asking: undefined,
      dates: undefined,
    });
  }

  /** Sends one change of an editor. A second one while it is on its way is dropped. */
  function send(editor: EventEditor, intent: Intent, change: Change, request: () => EventRequest) {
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
        if (outcome.status !== "ok") return;
        const waiting = latest.current.find((other) => other.key === editor.key);
        const savedLate = editor.base ? undefined : { event: true as const };
        // It is on the task by now, which stays.
        if (!editor.base && waiting?.task?.selected) {
          const title = editor.draft.title.trim();
          if (outcome.changed) notify(t("notice.created", { title }), outcome.changeId, title);
          return put({ ...waiting, savedLate });
        }
        if (!editor.base && !outcome.changed) return;
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        if (waiting && isChanged(editor.draft, waiting.draft)) {
          const gone = intent === "trash" || intent === "cancel" || waiting.gone;
          return put({ ...waiting, gone, savedLate, failure: undefined, conflict: undefined });
        }
        succeeded(editor, intent, outcome.changeId);
      },
    });
  }

  /** `dropExceptions` after the user was asked about them. */
  function save(editor: EventEditor, dropExceptions?: boolean) {
    if (sending.has(editor.key)) return;
    const { base, draft, userZone, newId } = editor;
    const problems = checkDraft(draft, base, userZone);
    const names = Object.keys(problems) as FieldName[];
    if (names.length > 0) {
      const say = (problem: Problem) =>
        problem.startsWith("rule.")
          ? tasks(`error.${problem as `rule.${RuleProblem}`}`)
          : t(`error.${problem as Exclude<Problem, `rule.${RuleProblem}`>}`);
      const errors = Object.fromEntries(names.map((name) => [name, say(problems[name]!)]));
      return put({ ...editor, errors, failure: undefined, confirming: false });
    }
    if (!base) {
      const input = { ...changeInput(null, draft), id: newId };
      const change: Change = { type: "create", event: viewOf(input, null, newId, userZone) };
      return send(editor, "save", change, () => ({ type: "create", input }));
    }
    const changes: EventInput = changeInput(draftOf(base, userZone), draft, editor.lost);
    const date = editor.scope === "one" ? base.occurrenceDate : null;
    // One occurrence has no rule.
    if (date) delete changes.recurrenceRule;
    // Nothing to send, for example because a lost attempt had saved all of it.
    if (Object.keys(changes).length === 0) return succeeded(editor, "save", null);
    const { change, request } = updateOf(base, { ...changes, ...(dropExceptions && { dropExceptions }) }, date, userZone);
    send(editor, "save", change, request);
  }

  /** The change of an event or a series, or of the occurrence on `date`. */
  function updateOf(base: EventView, input: EventInput, date: PlainDate | null, userZone: string) {
    const expected = () => core.latestVersion(base.id, base.version);
    const shown = () => viewOf(input, base, base.id, userZone);
    if (date) {
      const change: Change = { type: "occurrence", event: shown() };
      const request = (): EventRequest => ({
        type: "updateOccurrence",
        id: base.id,
        date,
        input: { ...input, expectedVersion: expected() },
      });
      return { change, request };
    }
    // The browser does not calculate the occurrences of a series.
    const change: Change = base.recurrenceRule
      ? { type: "pending", id: base.id }
      : { type: "update", event: shown() };
    const request = (): EventRequest => ({
      type: "update",
      id: base.id,
      input: { ...input, expectedVersion: expected() },
    });
    return { change, request };
  }

  /**
   * Saves what was dragged, without a dialog: `draft` is that of `base` with its
   * new times. Of an occurrence, `date` is its date in the series. `text` says it
   * afterwards, and `after` is called with every answer.
   */
  function move(
    base: EventView,
    draft: EventDraft,
    date: PlainDate | null,
    text: string,
    after: () => void,
  ) {
    const userZone = core.timeZone();
    const input = changeInput(draftOf(base, userZone), draft);
    if (date) delete input.recurrenceRule;
    if (Object.keys(input).length === 0) return;
    const { change, request } = updateOf(base, input, date, userZone);
    const { title } = base;
    const answered = (outcome: Outcome) => {
      after();
      if (outcome.status === "ok") {
        if (outcome.changeId) return core.undoable(text, outcome.changeId, title);
        return core.announce(text);
      }
      // Only the form can ask about changed dates that no longer fit.
      if (outcome.status === "invalid" && outcome.reason === "exceptions_without_occurrence") {
        return openChanged(base, draft, undefined, outcome.dates ?? []);
      }
      core.report(core.explain(outcome, title), base.id);
    };
    core.send({
      change,
      request,
      done: answered,
      late: (outcome) => {
        if (outcome.status === "ok") answered(outcome);
      },
    });
  }

  /** Completes an event or one occurrence, or opens it again. */
  function toggle(event: EventView, after?: (ok: boolean) => void) {
    const completed = !event.completed;
    const { id, title, version, occurrenceDate: date } = event;
    const next = { ...event, completed };
    const change: Change = { type: date ? "occurrence" : "update", event: next };
    const request = (): EventRequest => {
      const input = { expectedVersion: core.latestVersion(id, version) };
      return date
        ? { type: completed ? "completeOccurrence" : "reopenOccurrence", id, date, input }
        : { type: completed ? "complete" : "reopen", id, input };
    };
    const answered = (outcome: Outcome) => {
      after?.(outcome.status === "ok");
      if (outcome.status === "ok") {
        const text = t(`notice.${completed ? "completed" : "reopened"}`, { title });
        return notify(text, outcome.changeId, title);
      }
      core.announce("");
      core.report(core.explain(outcome, title), id);
    };
    core.announce(tasks(`announce.${completed ? "completed" : "reopened"}`, { title }));
    core.send({
      change,
      request,
      done: answered,
      late: (outcome) => {
        if (outcome.status === "ok") answered(outcome);
      },
    });
  }

  /** `toggle` from the form. Without input it is done with, else it stays. */
  function toggleFrom(editor: EventEditor) {
    if (sending.has(editor.key)) return;
    const base = editor.base!;
    const clean = !isUnsaved(editor);
    /** The form that stays says what the entry is, also after a failure. */
    const say = (completed: boolean) => {
      const waiting = latest.current.find((other) => other.key === editor.key);
      if (!waiting?.base) return;
      const occurrence = waiting.occurrence && { ...waiting.occurrence, completed };
      put({ ...waiting, base: { ...waiting.base, completed }, occurrence });
    };
    toggle(base, clean ? undefined : (ok) => say(ok ? !base.completed : base.completed));
    if (clean) return remove(editor);
    const completed = !base.completed;
    const occurrence = editor.occurrence && { ...editor.occurrence, completed };
    put({ ...editor, base: { ...base, completed }, occurrence });
  }

  /** The form of an event or series, with input that the user has yet to save. */
  function openChanged(
    base: EventView,
    draft: EventDraft,
    occurrence?: EventView,
    dates?: PlainDate[],
  ) {
    const zone = core.timeZone();
    const more = occurrence && { occurrence, series: base, scope: "series" as const };
    open(base, draftOf(base, zone), zone, { ...more, draft, dates });
  }

  /** The event, or the whole series. */
  function trash(editor: EventEditor) {
    if (sending.has(editor.key)) return;
    const target = targetOf(editor, "trash")!;
    send(editor, "trash", { type: "trash", id: target.id }, () => ({
      type: "trash",
      id: target.id,
      input: { expectedVersion: core.latestVersion(target.id, target.version) },
    }));
  }

  /** Removes one occurrence, or has it follow its series again. */
  function actOnOccurrence(editor: EventEditor, intent: "cancel" | "reset") {
    if (sending.has(editor.key)) return;
    const { id, version, occurrenceDate } = editor.occurrence!;
    const date = occurrenceDate!;
    const change: Change =
      intent === "cancel" ? { type: "cancel", id, date } : { type: "pending", id };
    send(editor, intent, change, () => ({
      type: `${intent}Occurrence`,
      id,
      date,
      input: { expectedVersion: core.latestVersion(id, version) },
    }));
  }

  function run(editor: EventEditor, intent: Intent) {
    if (intent === "save") return save(editor);
    if (intent === "trash") return trash(editor);
    actOnOccurrence(editor, intent);
  }

  /** For an event that is gone. */
  function saveAsNew(editor: EventEditor) {
    const series = { occurrence: undefined, series: undefined, scope: undefined };
    const unset = { gone: false, lost: [], dropped: false, typed: false };
    const fresh = { newId: crypto.randomUUID(), ...unset };
    save({ ...editor, ...series, ...fresh, base: null });
  }

  /** Between a new event and a new task. */
  function setKind(editor: EventEditor, task: boolean) {
    if (sending.has(editor.key) || !!editor.task?.selected === task) return;
    const next = selectKind(editor.draft, editor.task, task);
    put({ ...editor, ...next, errors: {}, failure: undefined, confirming: false });
  }

  function notifyTask({ draft }: EventEditor, answer: TaskAnswer) {
    const title = draft.title.trim();
    // As for any new task, if it only has a due date.
    if (draft.allDay) return core.announce(tasks("announce.added", { title }));
    notify(t("notice.plannedTask", { title }), answer.changeId, title);
  }

  function created(editor: EventEditor, answer: TaskAnswer) {
    remove(editor);
    const { taskId, blockId } = editor.task!;
    const id = editor.draft.allDay ? taskId : blockId;
    done.current = { key: editor.key, id, event: id };
    notifyTask(editor, answer);
  }

  /** The server has it from an earlier attempt, or had it and it was removed. */
  const sentBefore = (editor: EventEditor): EventEditor => ({
    ...editor,
    task: { ...editor.task!, ...newIds(), lost: [] },
    failure: t("entry.alreadySent"),
  });

  function finishTask(editor: EventEditor, sent: string, answer: TaskAnswer) {
    const entry = editor.task!;
    const kept = { ...editor, saving: false, confirming: false, failure: undefined };
    if (answer.status === "ok") {
      const older = !answer.changed && entry.lost.some((other) => other !== sent);
      return older ? put(sentBefore(kept)) : created(editor, answer);
    }
    if (answer.status === "not_found") return put(sentBefore(kept));
    const outcome = answer as Outcome;
    const errors: EventEditor["errors"] = {};
    if (answer.reason === "project_not_found") errors.projectId = t("error.projectGone");
    put({
      ...kept,
      errors,
      task: isUnknown(outcome) ? { ...entry, lost: [...entry.lost, sent] } : entry,
      failure: core.explain(outcome, editor.draft.title.trim()),
      signedOut: answer.status === "signed_out",
    });
  }

  /** `sent` is what goes to the server, to know it again after a lost answer. */
  function sendTask(editor: EventEditor, sent: string, transmit: Transmit) {
    if (sending.has(editor.key)) return;
    sending.add(editor.key);
    put({ ...editor, saving: true, confirming: false, failure: undefined, errors: {} });
    transmit(
      (answer) => {
        sending.delete(editor.key);
        finishTask(editor, sent, answer);
      },
      (answer) => {
        if (answer.status !== "ok") return;
        const waiting = latest.current.find((other) => other.key === editor.key);
        const savedLate = { task: true as const };
        // It is on the event by now, which stays.
        if (waiting && !waiting.task?.selected) {
          if (answer.changed) notifyTask(editor, answer);
          return put({ ...waiting, savedLate });
        }
        // Another attempt is on its way, which gets its own answer.
        if (waiting?.saving) return;
        // The form has other IDs by now, so what was sent with them stays.
        const former = !!waiting && waiting.task!.taskId !== editor.task!.taskId;
        const again = (other: EventEditor) => (former ? other : sentBefore(other));
        // As in `finishTask`: the server has what an earlier attempt sent.
        if (!answer.changed && editor.task!.lost.some((other) => other !== sent)) {
          if (waiting) put({ ...again(waiting), savedLate });
          return;
        }
        const changed =
          !!waiting &&
          (isChanged(editor.draft, waiting.draft) ||
            waiting.task?.projectId !== editor.task!.projectId ||
            waiting.task.minutes !== editor.task!.minutes);
        if (changed) return put({ ...again(waiting), savedLate });
        created(editor, answer);
      },
    );
  }

  const editor = editors[0];

  /** Closes the dialog, unless that would lose input. Then it asks. */
  function close() {
    if (!editor) return;
    // While saving, the input is kept until the server has it.
    if (editor.saving) return remove(editor);
    // Escape first answers an open question with "go back".
    if (editor.asking || editor.dates) {
      return put({ ...editor, asking: undefined, dates: undefined });
    }
    if (!isUnsaved(editor)) return remove(editor);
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
    move,
    toggle,
    toggleFrom,
    openChanged,
    put,
    save,
    trash,
    run,
    setScope,
    setKind,
    sendTask,
    takeOver,
    saveAsNew,
    close,
    /** Closes without asking, for "discard". */
    remove,
  };
}

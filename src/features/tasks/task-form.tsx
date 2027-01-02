// The form of a task, which the dialog and the panel beside a list use.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { More } from "@/components/ui/more";
import { ColorDot } from "@/components/ui/color-dot";
import { FocusButton, FocusTotal } from "@/features/focus/task-focus";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { today } from "@/lib/due-date";
import { formatPlainDate, formatPlainTime } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { maxLength, maxTagsPerTask } from "@/lib/task-input";
import { taskPriorities, type TaskPriority } from "@/lib/task-values";

import {
  checkDraft,
  seriesStart,
  tagLabel,
  toDraft,
  type Draft,
  type FieldName,
} from "./draft";
import { useMoreSummary } from "./more-summary";
import { NewSubtasks } from "./new-subtasks";
import { noRepeat, repeatFrom, ruleOf, type Repeat } from "@/lib/recurrence/repeat";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { RepeatField } from "./repeat-field";
import { useTasks } from "./tasks-provider";
import { progressOf, Subtasks } from "./subtasks";
import { TagField } from "./tag-field";
import type { Meta, TaskView } from "./types";
import { isUnsaved, newStart, type Editor } from "./use-task-editors";

export type TaskFormProps = {
  editor: Editor;
  /** The task of the editor as the lists have it now. */
  task: TaskView | undefined;
  /** Of a series, the date that the lists show. */
  shownDate?: string | null;
  meta: Meta;
  titleField: React.RefObject<HTMLInputElement | null>;
  /** In the panel beside a list: it stays open, and keeps the actions in view. */
  panel?: boolean;
  onClose: () => void;
  onChange: (editor: Editor) => void;
  onSubmit: (editor: Editor) => void;
  onTrash: (editor: Editor) => void;
  onDiscard: (editor: Editor) => void;
  onSaveAsNew: (editor: Editor) => void;
};

const noChanges = () => () => {};

/** What the form shows without "More". */
const shownFields = ["title", "projectId", "subtasks"];

const inputClass =
  "w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink";

export function TaskForm(props: TaskFormProps) {
  const { editor, task, shownDate, meta, titleField, panel, onChange, onSubmit, onTrash, onDiscard } = props;
  const { onClose, onSaveAsNew } = props;
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const { toggle, subtasks } = useTasks();
  const summaryText = useMoreSummary();
  const notesId = useId();
  const scopeName = useId();
  const dateField = useRef<HTMLInputElement>(null);
  const timeField = useRef<HTMLInputElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const { draft, errors, saving, confirming, conflict, failure, gone } = editor;

  // Whether there is something to move. Read like a store, which React asks again
  // after the commit, when the view that answers is up to date.
  const movable = useSyncExternalStore(
    noChanges,
    () => !!editor.tomorrow?.(),
    () => false,
  );
  const [, lookAgain] = useState(0);

  // The repetition that went with an emptied date, for when a date returns.
  const removed = useRef<Repeat>(null);
  // The date that was filled in because a repetition needs one.
  const [proposed, setProposed] = useState("");
  // Both are about the task as it was. The panel stays open after saving.
  const [known, setKnown] = useState(editor.base);
  if (known !== editor.base) {
    setKnown(editor.base);
    setProposed("");
  }
  // The first day while its field is empty for a moment.
  const emptiedDay = useRef("");
  useEffect(() => {
    removed.current = null;
    emptiedDay.current = "";
  }, [editor.base]);
  // The length had an error: its field stays while that is put right.
  const [faulty, setFaulty] = useState(false);
  if (errors.estimateMinutes && !faulty) setFaulty(true);
  const asked = useRef(false);
  // Whether the date had a value when its field got the focus, or since.
  const hadDate = useRef(false);

  // The button that answered a question goes away with it, and had the focus.
  useEffect(() => {
    const asking = confirming || !!conflict;
    if (
      asked.current &&
      !asking &&
      !document.activeElement?.matches("button, input, textarea")
    ) {
      titleField.current?.focus();
    }
    asked.current = asking;
  }, [confirming, conflict, titleField]);
  useEffect(() => {
    if (conflict) conflictBox.current?.focus();
  }, [conflict]);
  // Errors of the server open "More" too. Not while the focus is elsewhere.
  useEffect(() => {
    const active = document.activeElement;
    if (active !== document.body && !form.current?.contains(active)) return;
    if (active?.matches('[aria-invalid="true"]')) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  function set(values: Partial<Draft>) {
    if (saving) return;
    const next = { ...draft, ...values };
    // A day without a time is a whole day, also while it is typed.
    if (("dueDate" in values || "dueTime" in values) && !("wholeDay" in values)) {
      next.wholeDay = !!next.dueDate && !next.dueTime;
    }
    onChange({ ...editor, draft: next, errors: {} });
  }

  /** A repetition needs a date, so it proposes today. */
  function setRepeat(repeat: Repeat) {
    removed.current = null;
    if (repeat.mode === "never" || draft.dueDate) return set({ repeat });
    const date = today(new Date(), meta.timeZone);
    setProposed(date);
    set({ repeat, dueDate: date });
  }

  /** Also takes what needs the date. */
  function removeDate(values: Partial<Draft>) {
    if (draft.repeat.mode !== "never") removed.current = draft.repeat;
    set({ ...values, dueTime: "", wholeDay: false, lastDate: "", repeat: noRepeat });
  }

  function setDate(dueDate: string) {
    const repeat = dueDate && draft.repeat.mode === "never" ? removed.current : null;
    if (repeat) removed.current = null;
    // A task over several days keeps their number.
    const { lastDate } = draft;
    const before = draft.dueDate || emptiedDay.current;
    if (!dueDate) emptiedDay.current = before;
    const moved = dueDate && before && lastDate && addDays(lastDate, daysBetween(before, dueDate));
    set({ dueDate, ...(moved && { lastDate: moved }), ...(repeat && { repeat }) });
  }

  /** Whole days need a day, so they propose today. */
  function setWholeDay(wholeDay: boolean) {
    if (!wholeDay) return set({ wholeDay, lastDate: "" });
    const dueDate = draft.dueDate || today(new Date(), meta.timeZone);
    // A length that cannot be saved goes back to what the task has.
    const saved = editor.base ? toDraft(editor.base).estimateMinutes : "";
    const invalid = !!checkDraft(draft).estimateMinutes;
    set({ wholeDay, dueDate, dueTime: "", ...(invalid && { estimateMinutes: saved }) });
  }

  /** Back to one date, which has no repetition of its own. */
  function setScope(scope: "one" | "all") {
    const repeat = repeatFrom(editor.base!.recurrenceRule);
    const next = scope === "one" ? { ...draft, repeat } : draft;
    if (saving || scope === editor.scope) return;
    onChange({ ...editor, scope, draft: next, errors: {} });
  }

  /** Checks the input, for every way of saving it. Shows what is wrong. */
  function isValid() {
    const saved = editor.base ? toDraft(editor.base) : undefined;
    const found: Editor["errors"] = Object.fromEntries(
      // One date has no rule of its own to check.
      Object.entries(
        checkDraft(onlyThis ? { ...draft, repeat: noRepeat } : draft, meta.tags, saved),
      ).map(([field, error]) => [
        field,
        t(`error.${error}`, {
          max:
            field === "notes"
              ? maxLength.notes
              : field !== "tags"
                ? maxLength.title
                : error === "tooManyTags"
                  ? maxTagsPerTask
                  : maxLength.tagName,
        }),
      ]),
    );
    if (onlyThis && !draft.dueDate) found.dueDate = t("error.dateOfSeries");
    return show({ ...found, ...halfFilled() });
  }

  /** A half filled date or time field has no value, which would remove the date. */
  function halfFilled() {
    const found: Editor["errors"] = {};
    const until = form.current?.querySelector<HTMLInputElement>('[name="until"]');
    if (until?.validity.badInput) found.until = t("error.invalidDate");
    if (dateField.current?.validity.badInput) found.dueDate = t("error.invalidDate");
    if (timeField.current?.validity.badInput) found.dueTime = t("error.invalidTime");
    const last = form.current?.querySelector<HTMLInputElement>('[name="lastDate"]');
    if (last?.validity.badInput) found.lastDate = t("error.invalidDate");
    return found;
  }

  /** Says whether there is nothing to show. */
  function show(found: Editor["errors"]) {
    if (Object.keys(found).length === 0) return true;
    // At once, so that the field has its error when it gets the focus.
    flushSync(() => onChange({ ...editor, errors: found, confirming: false, conflict: undefined }));
    const first = Object.keys(found)[0]!;
    // A list is found by `data-field`, as its `name` is on a hidden input.
    form.current?.querySelector<HTMLElement>(`[data-field="${first}"], [name="${first}"]`)?.focus();
    return false;
  }

  /** Closes the dialog on the way to the timer or to tomorrow, unless input would be lost. */
  function leave() {
    // The input of the panel goes on in a dialog when its page is left.
    if (panel) return show(halfFilled());
    if (editor.confirming || !show(halfFilled())) return false;
    const clean = editor.saving || !isUnsaved(editor);
    onClose();
    return clean;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict || !isValid()) return;
    if (gone) return onSaveAsNew(editor);
    onSubmit(editor);
  }

  const message = (field: FieldName) => errors[field];
  const parentId = editor.base?.parentId;
  const options = meta.projects.filter(
    (project) => !project.archived || project.id === draft.projectId,
  );

  const onlyThis = editor.scope === "one";
  // Of a whole series, which counts from this day once it is saved.
  const start = newStart(editor, meta.tags);
  // The list belongs to the series. Of one date, only the one that the lists show
  // can be ticked, and nothing else be done with it.
  const fixed = onlyThis ? { tick: editor.base!.occurrenceDate === shownDate } : undefined;
  const typed = task && subtasks.adds[task.id]?.text.trim();
  const summary = [
    summaryText({
      date: draft.dueDate,
      time: draft.dueTime,
      minutes: draft.lastDate ? "" : draft.estimateMinutes,
      endDate: draft.wholeDay && draft.lastDate ? draft.lastDate : undefined,
      repeat: onlyThis ? noRepeat : draft.repeat,
      start: seriesStart(editor.base, draft),
      notes: draft.notes,
      priority: draft.priority,
      tags: [
        ...draft.tags.flatMap((key) => tagLabel(key, meta.tags) ?? []),
        ...(draft.tagText.trim() ? [draft.tagText.trim()] : []),
      ],
    }),
  ]
    .filter(Boolean)
    .join(" · ");

  const top = (
    <>
      {conflict && (
        <Conflict
          ref={conflictBox}
          conflict={conflict}
          meta={meta}
          saving={saving}
          onTakeOver={() =>
            onChange({
              ...editor,
              base: conflict.current,
              draft: toDraft(conflict.current),
              // What was sent is given up with the rest of the input.
              lost: editor.lost.filter((attempt) => attempt.scope !== editor.scope),
              errors: {},
              conflict: undefined,
            })
          }
          onOverwrite={() => {
            if (conflict.intent === "trash") return onTrash(editor);
            if (isValid()) onSubmit(editor);
          }}
        />
      )}
      {parentId && <p className="text-sm text-muted">{t("subtaskOf")}</p>}
      {editor.scope && !gone && (
        <fieldset className="flex flex-col">
          <legend className="font-medium">{t("scope.legend")}</legend>
          {(["one", "all"] as const).map((scope) => (
            <label key={scope} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="radio"
                name={scopeName}
                value={scope}
                checked={editor.scope === scope}
                aria-disabled={saving || undefined}
                onChange={() => setScope(scope)}
                className="size-5 shrink-0 accent-accent"
              />
              {t(`scope.${scope}`)}
            </label>
          ))}
        </fieldset>
      )}
      <TextField
        ref={titleField}
        name="title"
        label={t("field.title")}
        value={draft.title}
        error={message("title")}
        readOnly={saving}
        autoComplete="off"
        onChange={(event) => set({ title: event.target.value })}
      />
    </>
  );
  const notesField = (
    <div className="flex flex-col gap-1">
      <label htmlFor={notesId} className="font-medium">
        {t("field.notes")}
      </label>
      <textarea
        id={notesId}
        name="notes"
        rows={4}
        value={draft.notes}
        readOnly={saving}
        aria-invalid={errors.notes ? true : undefined}
        aria-describedby={errors.notes ? `${notesId}-error` : undefined}
        onChange={(event) => set({ notes: event.target.value })}
        className={`${inputClass} py-2`}
      />
      {errors.notes && (
        <p id={`${notesId}-error`} className="text-sm text-danger-ink">
          {message("notes")}
        </p>
      )}
    </div>
  );
  const projectField = !parentId && (
    <Select
      name="projectId"
      label={t("field.project")}
      value={draft.projectId}
      disabled={saving}
      options={[
        { value: "", label: t("inbox") },
        ...options.map((project) => ({
          value: project.id,
          label: project.name,
          icon: <ColorDot color={project.color} />,
        })),
        ...(draft.projectId && !options.some((project) => project.id === draft.projectId)
          ? [{ value: draft.projectId, label: t("unknownProject") }]
          : []),
      ]}
      onChange={(projectId) => set({ projectId })}
    />
  );
  const priorityField = (
    <Select<TaskPriority>
        name="priority"
        label={t("field.priority")}
        value={draft.priority}
        disabled={saving}
        options={taskPriorities.map((priority) => ({
          value: priority,
          label: t(`priority.${priority}`),
        }))}
        onChange={(priority) => set({ priority })}
    />
  );
  const dueFields = (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          ref={dateField}
          type="date"
          name="dueDate"
          label={t("field.dueDate")}
          value={draft.dueDate}
          error={message("dueDate")}
          readOnly={saving}
          max="9999-12-31"
          onChange={(event) => {
            if (event.target.value) hadDate.current = true;
            setDate(event.target.value);
          }}
          // Not while typing, when the date is empty for a moment.
          // Also fires when the cursor moves to another part of the date.
          onFocus={(event) => {
            if (event.target.value) hadDate.current = true;
          }}
          onBlur={(event) => {
            // One date cannot lose its day: saving says so.
            if (onlyThis) return;
            const { value, validity } = event.target;
            // Only if the user emptied it: a time may be entered first.
            const emptied = hadDate.current && !value && !validity.badInput;
            hadDate.current = false;
            if (emptied) removeDate({});
          }}
        />
        {/* Also with the whole day ticked, as typing a time is the way out of it. */}
        {(!draft.lastDate || errors.dueTime) && (
          <TextField
            ref={timeField}
            type="time"
            name="dueTime"
            label={t("field.dueTime")}
            value={draft.dueTime}
            error={message("dueTime")}
            readOnly={saving}
            onChange={(event) => {
              const dueTime = event.target.value;
              set({ dueTime, ...(dueTime && { wholeDay: false, lastDate: "" }) });
            }}
          />
        )}
        {draft.wholeDay && (
          <TextField
            type="date"
            name="lastDate"
            label={t("field.lastDate")}
            value={draft.lastDate}
            error={message("lastDate")}
            readOnly={saving}
            min={draft.dueDate || undefined}
            max="9999-12-31"
            onChange={(event) => set({ lastDate: event.target.value })}
          />
        )}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 self-start">
        <input
          type="checkbox"
          name="wholeDay"
          checked={draft.wholeDay}
          aria-disabled={saving || undefined}
          onChange={(event) => setWholeDay(event.target.checked)}
          className="size-5 shrink-0 accent-accent"
        />
        {t("field.wholeDay")}
      </label>
      {/* Several days have no length, but an error needs its field. */}
      {(!draft.lastDate || faulty) && (
        <TextField
          name="estimateMinutes"
          inputMode="numeric"
          autoComplete="off"
          label={t("field.estimate")}
          value={draft.estimateMinutes}
          error={message("estimateMinutes")}
          readOnly={saving}
          onChange={(event) => set({ estimateMinutes: event.target.value })}
        />
      )}
      {start && (
        <p className="text-sm text-muted">
          {start === draft.dueDate
            ? t(ruleOf(draft.repeat) ? "repeat.countsFrom" : "repeat.oneStays")
            : t(ruleOf(draft.repeat) ? "repeat.countsFromDate" : "repeat.oneStaysDate", {
                date: formatPlainDate(start, { locale }),
              })}
        </p>
      )}
      {draft.dueDate && !onlyThis && (
        <Button
          variant="quiet"
          className="self-start px-2!"
          aria-disabled={saving}
          onClick={() => {
            removeDate({ dueDate: "" });
            // The button goes away.
            dateField.current?.focus();
          }}
        >
          {t("removeDate")}
        </Button>
      )}
    </>
  );
  const repeatFields = (
    <>
      {onlyThis ? null : parentId ? (
        <p className="text-sm text-muted">{t("repeat.notForSubtasks")}</p>
      ) : (
        <RepeatField
          draft={draft}
          base={editor.base}
          errors={errors}
          readOnly={saving}
          proposed={!!proposed && proposed === draft.dueDate}
          onChange={setRepeat}
        />
      )}
    </>
  );
  const tagField = (
    <TagField
        tags={draft.tags}
        text={draft.tagText}
        known={meta.tags}
        error={message("tags")}
        readOnly={saving}
        onChange={(tags, tagText) => set({ tags, tagText })}
    />
  );
  const doneRow = editor.base && task && !gone && !task.pending && (
    <Button
      variant="secondary"
      className="self-start"
      aria-disabled={saving}
      onClick={(event) => {
        // A double click would also complete the date that follows.
        if (saving || event.detail > 1) return;
        toggle(task);
        // The panel stays on its task, and so does a dialog with input.
        if (!panel && !isUnsaved(editor)) onClose();
      }}
    >
      {t(task.status === "completed" ? "reopenEntry" : "completeEntry")}
    </Button>
  );
  const focusRow = editor.base && task && !gone && (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <FocusTotal task={task} />
      {task.status === "open" && !task.pending && (
        <span className="ml-auto flex flex-wrap justify-end gap-2">
          {movable && (
            <Button
              variant="secondary"
              aria-disabled={saving}
              // Not while input would stay open with the old date.
              onClick={() => {
                // It may have left the Today view since it was offered.
                const move = editor.tomorrow?.();
                if (!move) return lookAgain((count) => count + 1);
                if (leave()) move();
              }}
            >
              {t("tomorrow")}
            </Button>
          )}
          <FocusButton task={task} leave={leave} labelled />
        </span>
      )}
    </div>
  );
  const subtaskList = (
    <>
      {!editor.base && (
        <NewSubtasks draft={draft} error={message("subtasks")} readOnly={saving} onChange={set} />
      )}
      {task && !parentId && !gone && (
        <section className="flex flex-col gap-1">
          <h3 className="font-medium">
            {t("subtasks")}
            {task.subtasks.length > 0 && (
              <span className="ml-2 text-sm font-normal text-muted">
                {t("progress", progressOf(task))}
              </span>
            )}
          </h3>
          <p className="text-sm text-muted">
            {t(fixed ? "subtasksAllDates" : "subtasksAtOnce")}
          </p>
          {fixed && typed && (
            <p className="text-sm break-words">{t("subtaskNotAdded", { title: typed })}</p>
          )}
          <Subtasks
            task={task}
            fixed={fixed}
            color={meta.projects.find((other) => other.id === task.projectId)?.color}
          />
        </section>
      )}
    </>
  );
  const problems = (
    <>
      {gone && (
        <p role="alert" className="rounded-control border border-danger-ink bg-surface p-3">
          {t("gone")}
        </p>
      )}

      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}
    </>
  );
  const trashButton = editor.base && !gone && (
    <Button
      variant="quiet"
      className="text-danger-ink! px-2!"
      data-trash
      aria-disabled={saving}
      onClick={() => {
        if (editor.base!.occurrenceDate) onChange({ ...editor, asking: true, confirming: false });
        else onTrash(editor);
      }}
    >
      {t("trash")}
    </Button>
  );
  const remove = (removes: "one" | "all") => () => onTrash({ ...editor, removes });
  /** From the delete question back to the button that asked it. */
  function back() {
    flushSync(() => onChange({ ...editor, asking: false }));
    form.current?.querySelector<HTMLElement>("[data-trash]")?.focus();
  }
  const footer = editor.asking && !confirming && !conflict ? (
    <div role="group" aria-label={t("scope.remove")} className="flex flex-col gap-2">
      <p className="font-medium">{t("scope.remove")}</p>
      <div className="flex flex-wrap gap-2">
        <Button autoFocus aria-disabled={saving} onClick={remove("one")}>
          {t("scope.one")}
        </Button>
        <Button variant="secondary" aria-disabled={saving} onClick={remove("all")}>
          {t("scope.all")}
        </Button>
        <Button variant="quiet" onClick={back}>
          {t("scope.back")}
        </Button>
      </div>
    </div>
  ) : confirming ? (
    <DiscardQuestion
      // Asked again for another task, it takes the focus again.
      key={editor.then?.id}
      onKeep={() => onChange({ ...editor, confirming: false, then: undefined })}
      onDiscard={() => onDiscard(editor)}
    />
  ) : (
    !conflict && (
      <div className="flex flex-wrap justify-between gap-2">
        {/* The panel has it with the other actions. */}
        {(!panel && trashButton) || <span />}
        <Button
          type="submit"
          // Quiet while there is nothing to save, but never out of reach.
          variant={panel && !gone && !isUnsaved(editor) ? "secondary" : "primary"}
          pending={saving}
        >
          {t(gone ? "saveAsNew" : "save")}
        </Button>
      </div>
    )
  );

  const bottom = (
    <>
      {problems}
      {footer}
    </>
  );

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {top}
      {projectField}
      {subtaskList}
      {panel && (
        <>
          {doneRow}
          {focusRow}
          {!conflict && !confirming && trashButton && <div>{trashButton}</div>}
        </>
      )}
      <More
        summary={summary}
        force={!!editor.plan || Object.keys(errors).some((field) => !shownFields.includes(field))}
      >
        {dueFields}
        {notesField}
        {repeatFields}
        {priorityField}
        {tagField}
        {!panel && doneRow}
        {!panel && focusRow}
      </More>
      {panel ? (
        // Stays in view while the panel scrolls.
        <div className="sticky bottom-0 flex flex-col gap-4 bg-control-soft pt-2 pb-5">
          {bottom}
        </div>
      ) : (
        bottom
      )}
    </form>
  );
}

type ConflictProps = {
  ref: React.Ref<HTMLDivElement>;
  conflict: NonNullable<Editor["conflict"]>;
  meta: Meta;
  saving: boolean;
  onTakeOver: () => void;
  onOverwrite: () => void;
};

/** Says that the task was changed elsewhere, shows how, and asks what to do. */
function Conflict({ ref, conflict, meta, saving, onTakeOver, onOverwrite }: ConflictProps) {
  const t = useTranslations("Tasks");
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  const id = useId();
  const { current, intent } = conflict;
  const date = current.dueDate && formatPlainDate(current.dueDate, { locale });
  const due = !date
    ? t("conflict.noDue")
    : current.dueTime
      ? t("dueAt", { date, time: formatPlainTime(current.dueTime, { locale }) })
      : t("dueOn", { date });
  const scrolling = [t("field.title"), t("field.project"), t("field.tags"), t("field.notes")];
  const project = current.projectId
    ? (meta.projects.find((other) => other.id === current.projectId)?.name ?? t("unknownProject"))
    : t("inbox");
  const tags = current.tags.flatMap((key) => tagLabel(key, meta.tags) ?? []).join(", ");
  const rule =
    current.recurrenceRule && describeRule(current.recurrenceRule, current.recurrenceStart);
  const repeats = rule
    ? recurrenceText(rule, words, locale)
    : (current.recurrenceRule ?? t("repeat.never"));
  const rows: [string, string][] = [
    [t("field.title"), current.title],
    [t("field.project"), project],
    [t("field.tags"), tags || t("conflict.noTags")],
    [t("field.notes"), current.notes || t("conflict.noNotes")],
    [t("field.priority"), t(`priority.${current.priority}`)],
    [t("field.dueDate"), due],
    [t("field.repeat"), repeats],
    [t("conflict.status"), t(`status.${current.status}`)],
  ];

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-control border border-danger-ink bg-surface p-3"
    >
      <div role="alert">
        <h3 id={id} className="font-semibold">
          {t("conflict.title")}
        </h3>
        <p className="text-sm">{t(`conflict.${intent}`)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd
              // Long values scroll, also with the keyboard.
              {...(scrolling.includes(label) && { tabIndex: 0, "aria-label": label })}
              className="max-h-24 min-w-0 overflow-y-auto rounded-control break-words whitespace-pre-wrap"
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-disabled={saving} onClick={onTakeOver}>
          {t("conflict.takeOver")}
        </Button>
        <Button pending={saving} onClick={onOverwrite}>
          {t(intent === "save" ? "conflict.overwrite" : "conflict.trashAnyway")}
        </Button>
      </div>
    </div>
  );
}

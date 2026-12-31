"use client";

import { CircleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/text-field";
import { formatPlainDate, formatPlainTime } from "@/lib/format";
import { maxLength } from "@/lib/task-input";
import { taskPriorities, type TaskPriority } from "@/lib/task-values";

import { checkDraft, isChanged, toDraft, emptyDraft, type Draft, type DraftErrors } from "./draft";
import type { TaskView } from "./types";

export type Editor = {
  key: number;
  /** The ID that a new task gets, so that sending it again creates no second one. */
  newId: string;
  /** The task as the user last saw it, or `null` for a new one. */
  base: TaskView | null;
  draft: Draft;
  errors: DraftErrors;
  saving: boolean;
  /** Asking whether to discard the input. */
  confirming: boolean;
  /** What was sent without getting an answer, and may have been saved. */
  lost: Draft[];
  /** The task was moved to the trash elsewhere. */
  gone?: boolean;
  /** Why the last attempt to save failed. */
  failure?: string;
  /** It failed because the session has ended. */
  signedOut?: boolean;
  /** The task was changed elsewhere, and this is what the user wanted to do. */
  conflict?: { current: TaskView; intent: "save" | "trash" };
};

export const isUnsaved = (editor: Editor) =>
  isChanged(editor.base ? toDraft(editor.base) : emptyDraft, editor.draft);

type TaskDialogProps = {
  editor: Editor | undefined;
  onClose: () => void;
  onChange: (editor: Editor) => void;
  onSubmit: (editor: Editor) => void;
  onTrash: (editor: Editor) => void;
  onDiscard: (editor: Editor) => void;
  onSaveAsNew: (editor: Editor) => void;
};

const inputClass =
  "w-full rounded-md border border-control bg-background px-3 aria-invalid:border-danger";

export function TaskDialog({ editor, onClose, ...actions }: TaskDialogProps) {
  const t = useTranslations("Tasks");
  const titleField = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      // A new dialog for each task, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={onClose}
      title={editor?.base ? t("editTask") : t("newTask")}
      initialFocus={editor && !editor.base ? titleField : undefined}
    >
      {editor && <TaskForm editor={editor} titleField={titleField} {...actions} />}
    </Dialog>
  );
}

type TaskFormProps = Omit<TaskDialogProps, "editor" | "onClose"> & {
  editor: Editor;
  titleField: React.RefObject<HTMLInputElement | null>;
};

function TaskForm(props: TaskFormProps) {
  const { editor, titleField, onChange, onSubmit, onTrash, onDiscard, onSaveAsNew } = props;
  const t = useTranslations("Tasks");
  const notesId = useId();
  const priorityId = useId();
  const dateField = useRef<HTMLInputElement>(null);
  const timeField = useRef<HTMLInputElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const { draft, errors, saving, confirming, conflict, failure, gone } = editor;

  const asked = useRef(false);
  // Whether the date had a value when its field got the focus, or since.
  const hadDate = useRef(false);

  useEffect(() => {
    if (confirming) keepButton.current?.focus();
  }, [confirming]);
  // The button that answered a question goes away with it, and had the focus.
  useEffect(() => {
    const asking = confirming || !!conflict;
    if (
      asked.current &&
      !asking &&
      !document.activeElement?.matches("button, input, select, textarea")
    ) {
      titleField.current?.focus();
    }
    asked.current = asking;
  }, [confirming, conflict, titleField]);
  useEffect(() => {
    if (conflict) conflictBox.current?.focus();
  }, [conflict]);

  function set(values: Partial<Draft>) {
    if (!saving) onChange({ ...editor, draft: { ...draft, ...values }, errors: {} });
  }

  /** Checks the input, for every way of saving it. Shows what is wrong. */
  function isValid() {
    const found = checkDraft(draft);
    // A half filled date field has no value, which would remove the date.
    if (dateField.current?.validity.badInput) found.dueDate = "invalidDate";
    if (timeField.current?.validity.badInput) found.dueTime = "invalidTime";
    if (Object.keys(found).length === 0) return true;
    onChange({ ...editor, errors: found, confirming: false, conflict: undefined });
    const first = Object.keys(found)[0]!;
    form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    return false;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict || !isValid()) return;
    if (gone) return onSaveAsNew(editor);
    onSubmit(editor);
  }

  const message = (field: keyof Draft) => {
    const error = errors[field];
    if (!error) return undefined;
    return t(`error.${error}`, { max: field === "notes" ? maxLength.notes : maxLength.title });
  };

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {conflict && (
        <Conflict
          ref={conflictBox}
          conflict={conflict}
          saving={saving}
          onTakeOver={() =>
            onChange({
              ...editor,
              base: conflict.current,
              draft: toDraft(conflict.current),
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
          <p id={`${notesId}-error`} className="text-sm text-danger">
            {message("notes")}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={priorityId} className="font-medium">
          {t("field.priority")}
        </label>
        <select
          id={priorityId}
          name="priority"
          value={draft.priority}
          aria-disabled={saving || undefined}
          onChange={(event) => set({ priority: event.target.value as TaskPriority })}
          className={`${inputClass} min-h-11`}
        >
          {taskPriorities.map((priority) => (
            <option key={priority} value={priority}>
              {t(`priority.${priority}`)}
            </option>
          ))}
        </select>
      </div>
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
            set({ dueDate: event.target.value });
          }}
          // Not while typing, when the date is empty for a moment.
          // Also fires when the cursor moves to another part of the date.
          onFocus={(event) => {
            if (event.target.value) hadDate.current = true;
          }}
          onBlur={(event) => {
            const { value, validity } = event.target;
            // Only if the user emptied it: a time may be entered first.
            const emptied = hadDate.current && !value && !validity.badInput;
            hadDate.current = false;
            if (emptied && draft.dueTime) set({ dueTime: "" });
          }}
        />
        <TextField
          ref={timeField}
          type="time"
          name="dueTime"
          label={t("field.dueTime")}
          value={draft.dueTime}
          error={message("dueTime")}
          readOnly={saving}
          onChange={(event) => set({ dueTime: event.target.value })}
        />
      </div>
      {draft.dueDate && (
        <Button
          variant="quiet"
          className="self-start px-2!"
          aria-disabled={saving}
          onClick={() => {
            set({ dueDate: "", dueTime: "" });
            // The button goes away.
            dateField.current?.focus();
          }}
        >
          {t("removeDate")}
        </Button>
      )}

      {gone && (
        <p role="alert" className="rounded-md border border-danger bg-surface p-3">
          {t("gone")}
        </p>
      )}

      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && (
        <p role="alert" className="flex gap-2 rounded-md border border-danger bg-surface p-3">
          <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
          <span className="min-w-0 break-words">
            {failure}
            {editor.signedOut && (
              <>
                {" "}
                <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
                  {t("loginAgain")}
                </a>
              </>
            )}
          </span>
        </p>
      )}

      {confirming ? (
        <div role="group" aria-labelledby={`${notesId}-discard`} className="flex flex-col gap-2">
          <p id={`${notesId}-discard`} role="alert" className="font-semibold">
            {t("discardQuestion")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              ref={keepButton}
              variant="secondary"
              onClick={() => onChange({ ...editor, confirming: false })}
            >
              {t("keepEditing")}
            </Button>
            <Button variant="danger" onClick={() => onDiscard(editor)}>
              {t("discard")}
            </Button>
          </div>
        </div>
      ) : (
        !conflict && (
          <div className="flex flex-wrap justify-between gap-2">
            {editor.base && !gone ? (
              <Button
                variant="quiet"
                className="text-danger! px-2!"
                aria-disabled={saving}
                onClick={() => onTrash(editor)}
              >
                {t("trash")}
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" pending={saving}>
              {t(gone ? "saveAsNew" : "save")}
            </Button>
          </div>
        )
      )}
    </form>
  );
}

type ConflictProps = {
  ref: React.Ref<HTMLDivElement>;
  conflict: NonNullable<Editor["conflict"]>;
  saving: boolean;
  onTakeOver: () => void;
  onOverwrite: () => void;
};

/** Says that the task was changed elsewhere, shows how, and asks what to do. */
function Conflict({ ref, conflict, saving, onTakeOver, onOverwrite }: ConflictProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const id = useId();
  const { current, intent } = conflict;
  const date = current.dueDate && formatPlainDate(current.dueDate, { locale });
  const due = !date
    ? t("conflict.noDue")
    : current.dueTime
      ? t("dueAt", { date, time: formatPlainTime(current.dueTime, { locale }) })
      : t("dueOn", { date });
  const notesLabel = t("field.notes");
  const rows = [
    [t("field.title"), current.title],
    [notesLabel, current.notes || t("conflict.noNotes")],
    [t("field.priority"), t(`priority.${current.priority}`)],
    [t("field.dueDate"), due],
    [t("conflict.status"), t(`status.${current.status}`)],
  ];

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-md border border-danger bg-surface p-3"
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
              // Long notes scroll, also with the keyboard.
              {...(label === notesLabel && { tabIndex: 0, "aria-label": notesLabel })}
              className="max-h-24 min-w-0 overflow-y-auto rounded-md break-words whitespace-pre-wrap"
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

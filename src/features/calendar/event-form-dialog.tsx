"use client";

// Creates, changes and deletes an event. The input and what happens to it are in
// `use-event-editor.ts`.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent, type RefObject } from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { TextField } from "@/components/ui/text-field";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { eventYears } from "@/lib/event-input";
import { eventTimeText } from "@/lib/event-time";
import { maxLength } from "@/lib/task-input";

import { setAllDay, setStart, type EventDraft, type FieldName } from "./draft";
import type { EventEditor, useEventEditor } from "./use-event-editor";

type Events = ReturnType<typeof useEventEditor>;

const days = { min: `${eventYears.first}-01-01`, max: `${eventYears.last}-12-31` };

type Props = {
  events: Events;
  /** While the input waits, for example at the login. */
  hidden: boolean;
};

export function EventFormDialog({ events, hidden }: Props) {
  const t = useTranslations("Calendar");
  const titleField = useRef<HTMLInputElement>(null);
  const editor = hidden ? undefined : events.editor;
  useHoldErrors(!!events.editor);
  useBackCloses(!!editor, events.close);

  /** After saving or deleting: to the event if it is there, else to "New event". */
  function returnFocus(opener: Element | null) {
    const done = events.done();
    if (!editor || done?.key !== editor.key) return [];
    const shown = [...document.querySelectorAll(`[data-event="${done.id}"]`)];
    const same = shown.find((element) => element === opener) ?? null;
    return [same, ...shown, document.querySelector("[data-new-event]")];
  }

  return (
    <Dialog
      // A new dialog for each event, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={events.close}
      title={t(editor?.base ? "form.edit" : "form.new")}
      initialFocus={editor && !editor.base ? titleField : undefined}
      returnFocus={returnFocus}
    >
      {editor && <EventForm editor={editor} events={events} titleField={titleField} />}
    </Dialog>
  );
}

type FormProps = {
  editor: EventEditor;
  events: Events;
  titleField: RefObject<HTMLInputElement | null>;
};

function EventForm({ editor, events, titleField }: FormProps) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
  const cancel = useTranslations("Projects");
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  const { draft, errors, saving, confirming, conflict, failure, gone, userZone } = editor;

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  // The button that answered a question goes away with it, and had the focus.
  useEffect(() => {
    const asking = confirming || !!conflict;
    if (asked.current && !asking && !document.activeElement?.matches("button, input, textarea")) {
      titleField.current?.focus();
    }
    asked.current = asking;
  }, [confirming, conflict, titleField]);
  useEffect(() => {
    if (conflict) conflictBox.current?.focus();
  }, [conflict]);

  function change(next: EventDraft) {
    if (!saving) events.put({ ...editor, draft: next, errors: {} });
  }
  const set = (values: Partial<EventDraft>) => change({ ...draft, ...values });

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict) return;
    if (gone) return events.saveAsNew(editor);
    events.save(editor);
  }

  const field = (name: FieldName) => ({
    name,
    error: errors[name],
    readOnly: saving,
    value: draft[name],
  });
  const notesError = errors.notes && `${id}-notes-error`;

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {conflict && (
        <Conflict
          ref={conflictBox}
          editor={editor}
          onTakeOver={() => events.takeOver(editor)}
          onOverwrite={() =>
            conflict.intent === "trash" ? events.trash(editor) : events.save(editor)
          }
        />
      )}
      <TextField
        ref={titleField}
        {...field("title")}
        label={tasks("field.title")}
        maxLength={maxLength.title}
        autoComplete="off"
        onChange={(event) => set({ title: event.target.value })}
      />
      <label className="flex min-h-11 items-center gap-3 self-start font-medium">
        <input
          type="checkbox"
          role="switch"
          checked={draft.allDay}
          aria-disabled={saving || undefined}
          onChange={(event) => change(setAllDay(draft, event.target.checked))}
          className="size-5 accent-accent-ink"
        />
        {t("allDay")}
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          {...field("startDate")}
          {...days}
          label={t("field.start")}
          onChange={(event) => change(setStart(draft, { startDate: event.target.value }))}
        />
        {!draft.allDay && (
          <TextField
            type="time"
            {...field("startTime")}
            label={t("field.startTime")}
            onChange={(event) => change(setStart(draft, { startTime: event.target.value }))}
          />
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          {...field("endDate")}
          {...days}
          label={t(draft.allDay ? "field.lastDay" : "field.end")}
          onChange={(event) => set({ endDate: event.target.value })}
        />
        {!draft.allDay && (
          <TextField
            type="time"
            {...field("endTime")}
            label={t("field.endTime")}
            onChange={(event) => set({ endTime: event.target.value })}
          />
        )}
      </div>
      {!draft.allDay && draft.timeZone !== userZone && (
        <p className="text-sm break-words text-muted">
          {t("form.timesIn", { zone: draft.timeZone })}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-notes`} className="font-medium">
          {t("notes")}
        </label>
        <textarea
          id={`${id}-notes`}
          name="notes"
          rows={4}
          maxLength={maxLength.notes}
          value={draft.notes}
          readOnly={saving}
          aria-invalid={errors.notes ? true : undefined}
          aria-describedby={notesError || undefined}
          onChange={(event) => set({ notes: event.target.value })}
          className="w-full rounded-control border border-input bg-surface px-3 py-2 aria-invalid:border-danger-ink"
        />
        {errors.notes && (
          <p id={notesError || undefined} className="text-sm text-danger-ink">
            {errors.notes}
          </p>
        )}
      </div>

      {gone && (
        <p role="alert" className="rounded-control border border-danger-ink bg-surface p-3">
          {t("form.gone")}
        </p>
      )}
      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}

      {confirming ? (
        <DiscardQuestion
          onKeep={() => events.put({ ...editor, confirming: false })}
          onDiscard={() => events.remove(editor)}
        />
      ) : (
        !conflict && (
          <div className="flex flex-wrap justify-between gap-2">
            {editor.base && !gone ? (
              <Button
                variant="quiet"
                className="px-2! text-danger-ink!"
                aria-disabled={saving}
                onClick={() => events.trash(editor)}
              >
                {tasks("trash")}
              </Button>
            ) : (
              <span />
            )}
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={events.close}>
                {cancel("cancel")}
              </Button>
              <Button type="submit" pending={saving}>
                {gone ? t("form.saveAsNew") : tasks("save")}
              </Button>
            </div>
          </div>
        )
      )}
    </form>
  );
}

type ConflictProps = {
  ref: React.Ref<HTMLDivElement>;
  editor: EventEditor;
  onTakeOver: () => void;
  onOverwrite: () => void;
};

/** Says that the event was changed elsewhere, shows how, and asks what to do. */
function Conflict({ ref, editor, onTakeOver, onOverwrite }: ConflictProps) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
  const locale = useLocale();
  const id = useId();
  const { saving, draft, userZone } = editor;
  const { current, intent } = editor.conflict!;
  const when = eventTimeText(
    current.allDay
      ? current
      : { allDay: false, startsAt: new Date(current.startsAt), endsAt: new Date(current.endsAt) },
    { locale, timeZone: userZone },
  );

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
      <div className="flex flex-col gap-1 text-sm break-words">
        <p className="max-h-24 overflow-y-auto font-semibold">{current.title}</p>
        <p>{when}</p>
        {current.notes !== draft.notes && (
          // Long notes scroll, also with the keyboard.
          <p
            tabIndex={0}
            aria-label={t("notes")}
            className="max-h-24 overflow-y-auto rounded-control whitespace-pre-wrap"
          >
            {current.notes || tasks("conflict.noNotes")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-disabled={saving} onClick={onTakeOver}>
          {tasks("conflict.takeOver")}
        </Button>
        <Button pending={saving} onClick={onOverwrite}>
          {tasks(intent === "save" ? "conflict.overwrite" : "conflict.trashAnyway")}
        </Button>
      </div>
    </div>
  );
}

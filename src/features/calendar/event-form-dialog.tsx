"use client";

// Creates, changes and deletes an event. The input and what happens to it are in
// `use-event-editor.ts`.
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { RepeatInputs, type RepeatFieldName } from "@/components/repeat-inputs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { More } from "@/components/ui/more";
import { TextField } from "@/components/ui/text-field";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { eventYears } from "@/lib/event-input";
import { eventTimeText } from "@/lib/event-time";
import { formatPlainDate } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { noRepeat } from "@/lib/recurrence/repeat";
import { maxLength } from "@/lib/task-input";
import { tagLabel } from "@/features/tasks/draft";
import { useMoreSummary, useRuleText } from "@/features/tasks/more-summary";
import { NewSubtasks } from "@/features/tasks/new-subtasks";
import { useTasks } from "@/features/tasks/tasks-provider";

import { NotesField } from "./notes-field";
import { draftOf, isDay, setAllDay, setStart, type EventDraft, type FieldName } from "./draft";
import { ProjectField, TaskFields, useSaveTask } from "./new-entry-fields";
import { isEvent, pastMidnight, setEnd, taskDraft, type TaskEntry } from "./task-entry";
import { isUnsaved, type EventEditor, type useEventEditor } from "./use-event-editor";

type Events = ReturnType<typeof useEventEditor>;

const days = { min: `${eventYears.first}-01-01`, max: `${eventYears.last}-12-31` };

/** What the form shows without "More". */
const shownFields = ["title", "projectId", "subtasks"];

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

  /** After saving or deleting: to the event if it is there, else to "New entry". */
  function returnFocus(opener: Element | null) {
    const done = events.done();
    if (!editor || done?.key !== editor.key) return [];
    const all = (selector: string) => [...document.querySelectorAll(selector)];
    // The occurrence that was open, else another one of its series.
    const shown = all(`[data-event="${done.event}"]`);
    const others = all(`[data-event-id="${done.id}"]`);
    const same = shown.find((element) => element === opener) ?? null;
    return [same, ...shown, ...others, document.querySelector("[data-new-event]")];
  }

  return (
    <Dialog
      // A new dialog for each event, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={events.close}
      onDismiss={editor && (() => events.remove(editor))}
      title={t(editor?.base ? "form.edit" : "form.new")}
      initialFocus={editor && !editor.base ? titleField : undefined}
      returnFocus={returnFocus}
    >
      {editor &&
        // Only a new entry can be saved as a task, and stays one also after a conflict.
        (editor.task ? (
          <NewEntryForm editor={editor} events={events} titleField={titleField} />
        ) : (
          <EventForm editor={editor} events={events} titleField={titleField} />
        ))}
    </Dialog>
  );
}

/** An attempt of the other kind may have been saved, or was. */
function otherKind(editor: EventEditor) {
  if (!editor.task) return null;
  const other = isEvent(editor.draft) ? "Task" : "Event";
  if (editor.savedLate?.[other === "Event" ? "event" : "task"]) return `saved${other}` as const;
  const lost = other === "Event" ? editor.lost : editor.task.lost;
  return lost.length > 0 ? (`maybe${other}` as const) : null;
}

type FormProps = {
  editor: EventEditor;
  events: Events;
  titleField: RefObject<HTMLInputElement | null>;
};

function NewEntryForm(props: FormProps) {
  const saveTask = useSaveTask(props.events);
  return <EventForm {...props} saveTask={saveTask} />;
}

/** The form of a new entry and of an event. */
function EventForm({
  editor,
  events,
  titleField,
  saveTask,
}: FormProps & { saveTask?: ReturnType<typeof useSaveTask> }) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
  const cancel = useTranslations("Projects");
  const locale = useLocale();
  const summaryText = useMoreSummary();
  const { meta } = useTasks();
  const form = useRef<HTMLFormElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  const { draft, errors, saving, confirming, conflict, failure, gone, userZone } = editor;
  const { asking, dates, occurrence, scope } = editor;
  // One occurrence follows the rule of its series.
  const hasRule = gone || scope !== "one";
  const scoped = !!occurrence && !gone;
  // A new entry is a task as long as it can be one.
  const entry = editor.base || gone ? undefined : editor.task;
  const task = entry && !isEvent(draft) ? entry : undefined;
  const other = gone ? null : otherKind(editor);
  const multiDay = draft.endDate > draft.startDate && !pastMidnight(draft);
  const inZone = !draft.allDay && draft.timeZone !== userZone;
  const summary = [
    summaryText({
      date: draft.startDate,
      time: draft.allDay ? t("allDay") : draft.startTime,
      endDate: multiDay ? draft.endDate : undefined,
      endTime: draft.allDay ? undefined : draft.endTime,
      repeat: hasRule ? draft.repeat : noRepeat,
      notes: draft.notes,
      priority: task?.priority,
      tags: task && [
        ...task.tags.flatMap((key) => tagLabel(key, meta?.tags ?? []) ?? []),
        ...(task.tagText.trim() ? [task.tagText.trim()] : []),
      ],
    }),
    inZone && t("form.timesIn", { zone: draft.timeZone }),
  ]
    .filter(Boolean)
    .join(" · ");

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  // The button that answered a question goes away with it, and had the focus.
  useEffect(() => {
    const open = confirming || !!conflict || !!asking || !!dates;
    const focused = document.activeElement?.matches("button, input, textarea");
    if (asked.current && !open && !focused) titleField.current?.focus();
    asked.current = open;
  }, [confirming, conflict, asking, dates, titleField]);
  useEffect(() => {
    if (conflict) conflictBox.current?.focus();
  }, [conflict]);

  function change(next: EventDraft) {
    if (saving) return;
    events.put({ ...editor, draft: next, errors: {}, asking: undefined, dates: undefined });
  }
  const set = (values: Partial<EventDraft>) => change({ ...draft, ...values });
  function setEntry(values: Partial<TaskEntry>) {
    if (!saving) events.put({ ...editor, task: { ...entry!, ...values }, errors: {} });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict || asking || dates) return;
    if (gone) return events.saveAsNew(editor);
    if (task) return saveTask!(editor, task);
    events.save(editor);
  }

  const field = (name: Exclude<FieldName, RepeatFieldName>) => ({
    name,
    error: errors[name],
    readOnly: saving,
    value: draft[name],
  });

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {conflict && (
        <Conflict
          ref={conflictBox}
          editor={editor}
          onTakeOver={() => events.takeOver(editor)}
          onOverwrite={() => events.run(editor, conflict.intent)}
        />
      )}
      {scoped && (
        <fieldset className="flex flex-col">
          <legend className="font-medium">{t("scope.legend")}</legend>
          {(["one", "series"] as const).map((value) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="radio"
                name="scope"
                value={value}
                checked={scope === value}
                aria-disabled={saving || undefined}
                onChange={() => events.setScope(editor, value)}
                className="size-5 accent-accent-ink"
              />
              {t(`scope.${value}`)}
            </label>
          ))}
          {scope === "series" && <p className="text-sm text-muted">{t("scope.seriesHint")}</p>}
          {scope === "one" && occurrence.changed && (
            <Button
              variant="quiet"
              className="self-start px-2!"
              aria-disabled={saving}
              onClick={() =>
                isUnsaved(editor)
                  ? events.put({ ...editor, asking: "reset" })
                  : events.run(editor, "reset")
              }
            >
              {t("form.reset")}
            </Button>
          )}
          <p role="status" className="text-sm">
            {editor.dropped && t("scope.dropped")}
          </p>
        </fieldset>
      )}
      <TextField
        ref={titleField}
        {...field("title")}
        label={tasks("field.title")}
        maxLength={maxLength.title}
        autoComplete="off"
        onChange={(event) => set({ title: event.target.value })}
      />
      {task && <ProjectField entry={task} editor={editor} onChange={setEntry} />}
      {task && (
        <NewSubtasks
          draft={taskDraft(draft, task)}
          error={errors.subtasks}
          readOnly={saving}
          onChange={setEntry}
        />
      )}
      <More
        summary={summary}
        force={Object.keys(errors).some((name) => !shownFields.includes(name))}
      >
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <TextField
              type="date"
              {...field("startDate")}
              {...days}
              label={t("field.day")}
              onChange={(event) => change(setStart(draft, { startDate: event.target.value }))}
            />
          </div>
          <label className="flex min-h-11 items-center gap-3 font-medium">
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
        </div>
        {!draft.allDay && (
          <div className="grid grid-cols-2 gap-4">
            <TextField
              type="time"
              {...field("startTime")}
              label={t("field.start")}
              onChange={(event) => change(setStart(draft, { startTime: event.target.value }))}
            />
            <TextField
              type="time"
              {...field("endTime")}
              label={t("field.end")}
              onChange={(event) => change(setEnd(draft, event.target.value))}
            />
          </div>
        )}
        {!draft.allDay && isDay(draft.endDate) && draft.endDate > draft.startDate && (
          <p className="text-sm text-muted">
            {t("form.endsOn", { date: formatPlainDate(draft.endDate, { locale }) })}
          </p>
        )}
        {inZone && (
          <p className="text-sm break-words text-muted">
            {t("form.timesIn", { zone: draft.timeZone })}
          </p>
        )}
        <TextField
          type="date"
          {...field("endDate")}
          {...days}
          label={t("field.lastDay")}
          onChange={(event) => set({ endDate: event.target.value, rolled: false })}
        />
        <NotesField
          value={draft.notes}
          error={errors.notes}
          readOnly={saving}
          onChange={(notes) => set({ notes })}
        />
        {hasRule && <EventRepeat draft={draft} errors={errors} saving={saving} onChange={set} />}
        {task && <TaskFields entry={task} editor={editor} onChange={setEntry} />}
        {/* A series is completed one occurrence at a time. */}
        {editor.base && !gone && !conflict && !editor.base.recurrenceRule && (
          <Button
            variant="secondary"
            className="self-start"
            aria-disabled={saving}
            onClick={() => events.toggleFrom(editor)}
          >
            {tasks(editor.base.completed ? "reopenEntry" : "completeEntry")}
          </Button>
        )}
      </More>
      {/* There before the text, so that it is announced. */}
      <p
        role="status"
        className={other ? "rounded-control border border-danger-ink bg-surface p-3" : "sr-only"}
      >
        {other && t(`entry.${other}`)}
      </p>
      {gone && (
        <p role="alert" className="rounded-control border border-danger-ink bg-surface p-3">
          {t("form.gone")}
        </p>
      )}
      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}
      {/* By the buttons, where it is seen. There before the sentence, so that it is announced. */}
      {entry && (
        <p role="status" className={task ? "sr-only" : "text-sm text-muted"}>
          {!task && t("entry.eventOnly")}
        </p>
      )}

      {dates ? (
        <Question
          title={t("ask.datesTitle")}
          text={<DatesText dates={dates} />}
          onBack={() => events.put({ ...editor, dates: undefined })}
          back={t("ask.back")}
        >
          <Button pending={saving} onClick={() => events.save(editor, true)}>
            {t("ask.datesRemove")}
          </Button>
        </Question>
      ) : asking === "delete" ? (
        <Question
          title={t("ask.deleteTitle")}
          onBack={() => events.put({ ...editor, asking: undefined })}
          back={cancel("cancel")}
        >
          <Button pending={saving} onClick={() => events.run(editor, "cancel")}>
            {t("scope.one")}
          </Button>
          <Button
            variant="secondary"
            aria-disabled={saving}
            onClick={() => events.run(editor, "trash")}
          >
            {t("scope.series")}
          </Button>
        </Question>
      ) : asking === "reset" ? (
        <Question
          title={t("ask.resetTitle")}
          text={t("ask.resetText")}
          onBack={() => events.put({ ...editor, asking: undefined })}
          back={cancel("cancel")}
        >
          <Button pending={saving} onClick={() => events.run(editor, "reset")}>
            {t("form.reset")}
          </Button>
        </Question>
      ) : confirming ? (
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
                onClick={() =>
                  occurrence
                    ? events.put({ ...editor, asking: "delete" })
                    : events.trash(editor)
                }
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
                {gone ? t("form.saveAsNew") : other ? t("entry.saveAnyway") : tasks("save")}
              </Button>
            </div>
          </div>
        )
      )}
    </form>
  );
}

type RepeatProps = {
  draft: EventDraft;
  errors: EventEditor["errors"];
  saving: boolean;
  onChange: (values: Partial<EventDraft>) => void;
};

/** How often the event repeats, with the rule in words. */
function EventRepeat({ draft, errors, saving, onChange }: RepeatProps) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
  const ruleText = useRuleText();
  const { repeat, startDate } = draft;
  const words = ruleText(repeat, startDate);
  const parts = words?.parts;

  return (
    <RepeatInputs
      repeat={repeat}
      errors={errors}
      readOnly={saving}
      onChange={(next) => onChange({ repeat: next })}
    >
      {repeat.mode !== "never" && (
        <div data-repeat-summary className="flex flex-col gap-1 text-sm">
          {repeat.mode === "other" && (
            <p className="break-words">{t("form.unsupportedRule", { rule: repeat.stored })}</p>
          )}
          {words && <p className="font-medium">{words.text}</p>}
          {parts?.frequency === "MONTHLY" && parts.day !== null && parts.day > 28 && (
            <p className="text-muted">{tasks("repeat.shortMonths", { day: parts.day })}</p>
          )}
          {parts?.frequency === "YEARLY" && startDate.endsWith("-02-29") && (
            <p className="text-muted">{tasks("repeat.leapYears")}</p>
          )}
        </div>
      )}
    </RepeatInputs>
  );
}

/** As many dates as are named before the rest is counted. */
const NAMED_DATES = 5;

function DatesText({ dates }: { dates: string[] }) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const named = dates.slice(0, NAMED_DATES).map((date) => formatPlainDate(date, { locale }));
  const rest = dates.length - named.length;
  const list = named.join(", ");
  return t("ask.dates", {
    dates: rest > 0 ? t("ask.andMore", { dates: list, count: rest }) : list,
  });
}

type QuestionProps = {
  title: string;
  text?: ReactNode;
  back: string;
  onBack: () => void;
  /** The buttons of the other answers. */
  children: ReactNode;
};

/** In place of the buttons of the form, until it is answered. */
function Question({ title, text, back, onBack, children }: QuestionProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-control border border-danger-ink bg-surface p-3"
    >
      <div role="alert">
        <h3 id={id} className="font-semibold">
          {title}
        </h3>
        {text && <p className="text-sm">{text}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {children}
        <Button variant="quiet" onClick={onBack}>
          {back}
        </Button>
      </div>
    </div>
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
  const words = useTranslations("Recurrence");
  const { current, intent } = editor.conflict!;
  const ruleText = (series: typeof current) => {
    // The weekday that the series has in its own zone.
    const start = draftOf(series, userZone).startDate;
    const parts = describeRule(series.recurrenceRule!, start);
    return parts && recurrenceText(parts, words, locale);
  };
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
        {/* A long title scrolls, also with the keyboard. */}
        <p tabIndex={0} className="max-h-24 overflow-y-auto rounded-control font-semibold">
          {current.title}
        </p>
        <p>{when}</p>
        {current.recurrenceRule && <p>{ruleText(current)}</p>}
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
          {intent === "save" && tasks("conflict.overwrite")}
          {intent === "trash" && tasks("conflict.trashAnyway")}
          {intent === "cancel" && t("conflict.cancelAnyway")}
          {intent === "reset" && t("conflict.resetAnyway")}
        </Button>
      </div>
    </div>
  );
}

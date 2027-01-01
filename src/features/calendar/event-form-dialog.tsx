"use client";

// Creates, changes and deletes an event. The input and what happens to it are in
// `use-event-editor.ts`.
import { Check } from "lucide-react";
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
import { TextField } from "@/components/ui/text-field";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { eventYears } from "@/lib/event-input";
import { eventTimeText } from "@/lib/event-time";
import { formatPlainDate } from "@/lib/format";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { ruleOf } from "@/lib/recurrence/repeat";
import { parseRule } from "@/lib/recurrence/rule";
import { maxLength } from "@/lib/task-input";

import { NotesField } from "./notes-field";
import { draftOf, setAllDay, setStart, type EventDraft, type FieldName } from "./draft";
import { TaskEntryForm } from "./task-entry-form";
import { isUnsaved, type EventEditor, type useEventEditor } from "./use-event-editor";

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

  const asTask = !!editor?.task?.selected;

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
      title={t(editor?.base ? "form.edit" : asTask ? "form.newTask" : "form.new")}
      initialFocus={editor && !editor.base ? titleField : undefined}
      returnFocus={returnFocus}
    >
      {editor && (
        <div className="flex flex-col gap-4">
          {!editor.base && (
            <div>
              <KindChoice editor={editor} events={events} />
              <OtherKindWarning editor={editor} />
            </div>
          )}
          {asTask ? (
            <TaskEntryForm editor={editor} events={events} titleField={titleField} />
          ) : (
            <EventForm editor={editor} events={events} titleField={titleField} />
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Whether the new entry is an event or a task. */
function KindChoice({ editor, events }: { editor: EventEditor; events: Events }) {
  const t = useTranslations("Calendar");
  return (
    <fieldset>
      <legend className="sr-only">{t("entry.legend")}</legend>
      <div className="grid grid-cols-2 gap-1 rounded-control bg-control p-1">
        {(["event", "task"] as const).map((kind) => (
          <label key={kind} className="cursor-pointer">
            <input
              type="radio"
              name="kind"
              checked={(kind === "task") === !!editor.task?.selected}
              aria-disabled={editor.saving || undefined}
              onChange={() => events.setKind(editor, kind === "task")}
              className="peer sr-only"
            />
            {/* The mark does not rely on colour, and keeps its place while hidden. */}
            <span className="flex min-h-11 items-center justify-center gap-2 rounded-control font-medium peer-checked:bg-surface peer-checked:text-text-strong peer-focus-visible:outline-3 peer-focus-visible:outline-focus-ring peer-checked:[&>svg]:visible">
              <Check aria-hidden="true" className="invisible size-4 shrink-0" />
              {t(`entry.${kind}`)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** An attempt of the kind that is not chosen may have been saved, or was. */
function OtherKindWarning({ editor }: { editor: EventEditor }) {
  const t = useTranslations("Calendar");
  const other = editor.task?.selected ? "Event" : "Task";
  const saved = editor.savedLate?.[other === "Event" ? "event" : "task"];
  const lost = other === "Event" ? editor.lost : (editor.task?.lost ?? []);
  const state = saved ? "saved" : lost.length > 0 ? "maybe" : null;
  // There before the text, so that it is announced.
  return (
    <p
      role="status"
      className={state ? "mt-3 rounded-control border border-danger-ink bg-surface p-3" : undefined}
    >
      {state && t(`entry.${state}${other}`)}
    </p>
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
  const form = useRef<HTMLFormElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  const { draft, errors, saving, confirming, conflict, failure, gone, userZone } = editor;
  const { asking, dates, occurrence, scope } = editor;
  // One occurrence follows the rule of its series.
  const hasRule = gone || scope !== "one";
  const scoped = !!occurrence && !gone;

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

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict || asking || dates) return;
    if (gone) return events.saveAsNew(editor);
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
      {hasRule && <EventRepeat draft={draft} errors={errors} saving={saving} onChange={set} />}
      <NotesField
        value={draft.notes}
        error={errors.notes}
        readOnly={saving}
        onChange={(notes) => set({ notes })}
      />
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

      {gone && (
        <p role="alert" className="rounded-control border border-danger-ink bg-surface p-3">
          {t("form.gone")}
        </p>
      )}
      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}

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
                {gone ? t("form.saveAsNew") : tasks("save")}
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
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  const { repeat, startDate } = draft;
  const rule = ruleOf(repeat);
  const valid = rule !== null && "rule" in parseRule(rule);
  const parts = valid ? describeRule(rule, startDate || null) : null;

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
          {parts && <p className="font-medium">{recurrenceText(parts, words, locale)}</p>}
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

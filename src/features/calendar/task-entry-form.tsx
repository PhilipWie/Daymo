"use client";

// A new entry as a task, with a time block or only a due date. What is typed and
// what happens to it are in `use-event-editor.ts` and `task-entry.ts`.
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";

import { LengthInputs } from "@/components/length-inputs";
import { Button } from "@/components/ui/button";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { TextField } from "@/components/ui/text-field";
import { usePlanning } from "@/features/planning/planning-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { listKey, type TaskView } from "@/features/tasks/types";
import { blockTimes } from "@/lib/block-times";
import { eventYears } from "@/lib/event-input";
import { maxLength } from "@/lib/task-input";

import { setAllDay, setStart, type EventDraft } from "./draft";
import { NotesField } from "./notes-field";
import { checkTask, type TaskEntry } from "./task-entry";
import type { EventEditor, useEventEditor } from "./use-event-editor";

type Props = {
  editor: EventEditor;
  events: ReturnType<typeof useEventEditor>;
  titleField: RefObject<HTMLInputElement | null>;
};

export function TaskEntryForm({ editor, events, titleField }: Props) {
  const t = useTranslations("Calendar");
  const tasksText = useTranslations("Tasks");
  const planningText = useTranslations("Planning");
  const cancel = useTranslations("Projects");
  const projectId = useId();
  const form = useRef<HTMLFormElement>(null);
  const asked = useRef(false);
  const { send, meta, loadMeta } = useTasks();
  const planning = usePlanning();
  const { draft, errors, saving, confirming, failure } = editor;
  const entry = editor.task!;

  // Each time, as projects may have changed elsewhere.
  const [unread, setUnread] = useState(false);
  const read = () => {
    setUnread(false);
    void loadMeta().then((failed) => setUnread(!!failed));
  };
  const readOnce = useRef(read);
  useEffect(() => readOnce.current(), []);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  // The button that answered the question goes away with it, and had the focus.
  useEffect(() => {
    if (asked.current && !confirming && document.activeElement === document.body) {
      titleField.current?.focus();
    }
    asked.current = confirming;
  }, [confirming, titleField]);

  function change(next: EventDraft, values: Partial<TaskEntry> = {}) {
    if (saving) return;
    events.put({ ...editor, draft: next, task: { ...entry, ...values }, errors: {} });
  }
  const set = (values: Partial<EventDraft>) => change({ ...draft, ...values });

  const projects = meta?.projects.filter((project) => !project.archived) ?? [];
  const times = draft.allDay
    ? null
    : blockTimes(
        { day: draft.startDate, time: draft.startTime, minutes: entry.minutes },
        draft.timeZone,
      );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const problems = checkTask(draft, entry);
    if (problems.length > 0) {
      const say = {
        title: t("error.titleMissing"),
        startDate: t("error.invalidDate"),
        startTime: t("error.invalidTime"),
        minutes: t("error.invalidLength"),
      };
      const found = Object.fromEntries(problems.map((name) => [name, say[name]]));
      return events.put({ ...editor, errors: found, failure: undefined, confirming: false });
    }
    const { taskId, blockId } = entry;
    const { notes, startDate, startTime, timeZone, allDay } = draft;
    const title = draft.title.trim();
    const input = { id: taskId, title, notes, projectId: entry.projectId || null };
    const view: TaskView = {
      ...input,
      priority: "none",
      status: "open",
      dueDate: allDay ? startDate : null,
      dueTime: null,
      recurrenceRule: null,
      recurrenceStart: null,
      parentId: null,
      tags: [],
      subtasks: [],
      // At the end of its list.
      position: Number.MAX_SAFE_INTEGER,
      createdAt: new Date().toISOString(),
      version: 1,
      pending: true,
    };

    if (allDay) {
      const due = { ...input, dueDate: startDate };
      return events.sendTask(editor, JSON.stringify(due), (done, late) =>
        send({
          change: { type: "create", task: view },
          request: () => ({ type: "create", input: due }),
          lists: [listKey(input.projectId)],
          done,
          late,
        }),
      );
    }

    const block = {
      id: blockId,
      start: `${startDate}T${startTime}`,
      minutes: Number(entry.minutes),
      timeZone,
    };
    const project = projects.find((other) => other.id === input.projectId);
    const planned = { blockId, ...times!, version: 1, more: 0 };
    events.sendTask(editor, JSON.stringify({ input, block }), (done, late) =>
      planning.send({
        change: {
          type: "create",
          id: blockId,
          taskId,
          title,
          ...times!,
          created: {
            task: { ...view, planned },
            projectName: project?.name ?? null,
            projectColor: project?.color ?? null,
          },
        },
        taskId,
        request: () => ({ type: "createWithTask", input: { task: input, block } }),
        done,
        late,
      }),
    );
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <TextField
        ref={titleField}
        name="title"
        value={draft.title}
        error={errors.title}
        readOnly={saving}
        label={tasksText("field.title")}
        maxLength={maxLength.title}
        autoComplete="off"
        onChange={(event) => set({ title: event.target.value })}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={projectId} className="font-medium">
          {tasksText("field.project")}
        </label>
        <select
          id={projectId}
          name="projectId"
          value={entry.projectId}
          aria-disabled={saving || undefined}
          aria-invalid={errors.projectId ? true : undefined}
          aria-describedby={errors.projectId ? `${projectId}-error` : undefined}
          onChange={(event) => change(draft, { projectId: event.target.value })}
          className="min-h-11 w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink"
        >
          <option value="">{tasksText("inbox")}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
          {entry.projectId && !projects.some((project) => project.id === entry.projectId) && (
            <option value={entry.projectId}>{tasksText("unknownProject")}</option>
          )}
        </select>
        {errors.projectId && (
          <p id={`${projectId}-error`} className="text-sm text-danger-ink">
            {errors.projectId}
          </p>
        )}
        <p role="status" className="text-sm text-muted">
          {unread ? t("entry.projectsFailed") : !meta && t("entry.projectsLoading")}
        </p>
        {unread && (
          <Button variant="quiet" className="self-start px-2!" onClick={read}>
            {t("entry.retry")}
          </Button>
        )}
      </div>
      <label className="flex min-h-11 items-center gap-3 self-start font-medium">
        <input
          type="checkbox"
          role="switch"
          checked={draft.allDay}
          aria-disabled={saving || undefined}
          onChange={(event) => {
            if (!saving) change(setAllDay(draft, event.target.checked));
          }}
          className="size-5 accent-accent-ink"
        />
        {t("entry.noTime")}
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          name="startDate"
          value={draft.startDate}
          error={errors.startDate}
          readOnly={saving}
          min={`${eventYears.first}-01-01`}
          max={`${eventYears.last}-12-31`}
          label={draft.allDay ? t("entry.dueDay") : planningText("day")}
          onChange={(event) => change(setStart(draft, { startDate: event.target.value }))}
        />
        {!draft.allDay && (
          <TextField
            type="time"
            name="startTime"
            value={draft.startTime}
            error={errors.startTime}
            readOnly={saving}
            label={planningText("start")}
            onChange={(event) => change(setStart(draft, { startTime: event.target.value }))}
          />
        )}
      </div>
      {!draft.allDay && (
        <LengthInputs
          value={entry.minutes}
          error={errors.minutes}
          readOnly={saving}
          times={times}
          timeZone={draft.timeZone}
          onChange={(minutes) => change(draft, { minutes })}
        />
      )}
      <NotesField
        value={draft.notes}
        error={errors.notes}
        readOnly={saving}
        onChange={(notes) => set({ notes })}
      />

      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}

      {confirming ? (
        <DiscardQuestion
          onKeep={() => events.put({ ...editor, confirming: false })}
          onDiscard={() => events.remove(editor)}
        />
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={events.close}>
            {cancel("cancel")}
          </Button>
          <Button type="submit" pending={saving}>
            {tasksText("save")}
          </Button>
        </div>
      )}
    </form>
  );
}

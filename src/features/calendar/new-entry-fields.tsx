"use client";

// What a new entry has as a task: its project and the fields under "More", and
// how it is saved. What is typed is in `use-event-editor.ts`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ColorDot } from "@/components/ui/color-dot";
import { Select } from "@/components/ui/select";
import { checkDraft, createInput, pendingTask, settle } from "@/features/tasks/draft";
import { NewSubtasks } from "@/features/tasks/new-subtasks";
import { TagField } from "@/features/tasks/tag-field";
import { useTasks } from "@/features/tasks/tasks-provider";
import { listKey } from "@/features/tasks/types";
import { maxLength, maxTagsPerTask } from "@/lib/task-input";
import { taskPriorities, type TaskPriority } from "@/lib/task-values";

import { taskDraft, type TaskEntry } from "./task-entry";
import type { EventEditor, useEventEditor } from "./use-event-editor";

type Props = {
  entry: TaskEntry;
  editor: EventEditor;
  onChange: (values: Partial<TaskEntry>) => void;
};

export function ProjectField({ entry, editor, onChange }: Props) {
  const t = useTranslations("Calendar");
  const tasks = useTranslations("Tasks");
  const { meta, loadMeta } = useTasks();
  // Each time, as projects may have changed elsewhere.
  const [unread, setUnread] = useState(false);
  const read = () => {
    setUnread(false);
    void loadMeta().then((failed) => setUnread(!!failed));
  };
  const readOnce = useRef(read);
  useEffect(() => readOnce.current(), []);
  const projects = meta?.projects.filter((project) => !project.archived) ?? [];

  return (
    <div className="flex flex-col gap-1">
      <Select
        name="projectId"
        label={tasks("field.project")}
        value={entry.projectId}
        disabled={editor.saving}
        error={editor.errors.projectId}
        options={[
          { value: "", label: tasks("inbox") },
          ...projects.map((project) => ({
            value: project.id,
            label: project.name,
            icon: <ColorDot color={project.color} />,
          })),
          ...(entry.projectId && !projects.some((project) => project.id === entry.projectId)
            ? [{ value: entry.projectId, label: tasks("unknownProject") }]
            : []),
        ]}
        onChange={(projectId) => onChange({ projectId })}
      />
      <p role="status" className={unread || !meta ? "text-sm text-muted" : "sr-only"}>
        {unread ? t("entry.projectsFailed") : !meta && t("entry.projectsLoading")}
      </p>
      {unread && (
        <Button variant="quiet" className="self-start px-2!" onClick={read}>
          {t("entry.retry")}
        </Button>
      )}
    </div>
  );
}

export function TaskFields({ entry, editor, onChange }: Props) {
  const t = useTranslations("Tasks");
  const { meta } = useTasks();
  const { errors, saving, draft } = editor;

  return (
    <>
      <Select<TaskPriority>
        name="priority"
        label={t("field.priority")}
        value={entry.priority}
        disabled={saving}
        options={taskPriorities.map((priority) => ({
          value: priority,
          label: t(`priority.${priority}`),
        }))}
        onChange={(priority) => onChange({ priority })}
      />
      <TagField
        tags={entry.tags}
        text={entry.tagText}
        known={meta?.tags ?? []}
        error={errors.tags}
        readOnly={saving}
        onChange={(tags, tagText) => onChange({ tags, tagText })}
      />
      <NewSubtasks
        draft={taskDraft(draft, entry)}
        error={errors.subtasks}
        readOnly={saving}
        onChange={onChange}
      />
    </>
  );
}

/** Creates the task that a new entry is. */
export function useSaveTask(events: ReturnType<typeof useEventEditor>) {
  const t = useTranslations("Tasks");
  const calendar = useTranslations("Calendar");
  const { send, meta } = useTasks();

  return (editor: EventEditor, entry: TaskEntry) => {
    const known = meta?.tags ?? [];
    let errors = events.check(editor);
    const { allDay } = editor.draft;
    // A task needs a length, which an event does not.
    if (!errors && !allDay && !(Number(taskDraft(editor.draft, entry).estimateMinutes) > 0)) {
      errors = { endTime: calendar("error.endBeforeStart") };
    }
    // The times say the rest of the task, and are checked above.
    const found = errors ? {} : checkDraft(taskDraft(editor.draft, entry), known);
    const wrong = (["notes", "tags", "subtasks"] as const).filter((field) => found[field]);
    if (wrong.length > 0) {
      const max = (field: string) =>
        field === "notes"
          ? maxLength.notes
          : field === "subtasks"
            ? maxLength.title
            : found.tags === "tooManyTags"
              ? maxTagsPerTask
              : maxLength.tagName;
      errors = Object.fromEntries(
        wrong.map((field) => [field, t(`error.${found[field]!}`, { max: max(field) })]),
      );
    }
    if (errors) return events.put({ ...editor, errors, failure: undefined, confirming: false });

    // Kept in the editor, so that another attempt sends the same IDs.
    const draft = settle(taskDraft(editor.draft, entry), known, () => crypto.randomUUID());
    const { tags, tagText, subtasks, subtaskText } = draft;
    const kept = { ...entry, tags, tagText, subtasks, subtaskText };
    const input = { ...createInput(draft, known), id: entry.taskId };
    events.sendTask({ ...editor, task: kept }, JSON.stringify(input), (done, late) =>
      send({
        change: { type: "create", task: pendingTask(input, draft, known) },
        request: () => ({ type: "create", input }),
        lists: [listKey(input.projectId)],
        done,
        late,
      }),
    );
  };
}

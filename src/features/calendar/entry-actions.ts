// What a press on an entry of the calendar or of Today does: its check box
// completes it, the rest opens it.
import { useTasks } from "@/features/tasks/tasks-provider";
import type { TaskView } from "@/features/tasks/types";

import type { EntryView, UnplannedTask } from "./types";

const blank = {
  notes: "",
  priority: "none",
  status: "open",
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 0,
  createdAt: "",
} satisfies Partial<TaskView>;

/** As far as a change of the calendar needs the task. */
export function taskOf({ task, completed }: EntryView): TaskView {
  return {
    ...blank,
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    status: completed ? "completed" : "open",
    dueDate: task.date,
    lastDate: task.lastDate,
    dueTime: task.dueTime?.slice(0, 5) ?? null,
    estimateMinutes: task.estimateMinutes,
    projectId: task.projectId,
    parentId: task.parent?.id ?? null,
    version: task.version,
    // A date of a series, whose rule only the server has.
    ...(task.occurrenceDate && { occurrenceDate: task.occurrenceDate }),
  };
}

/** A task without a time, which the calendar can give one. */
export const taskOfUnplanned = (task: UnplannedTask): TaskView => ({ ...blank, ...task });

export function useToggleEntry() {
  const { toggle } = useTasks();
  return (entry: EntryView) => toggle(taskOf(entry));
}

/** Opens the form of the task, of a series as the date of the entry. */
export function useOpenEntry() {
  const { openById } = useTasks();
  return ({ id, title, occurrenceDate, completed }: EntryView) =>
    void openById(id, title, occurrenceDate ? { date: occurrenceDate, done: completed } : undefined);
}

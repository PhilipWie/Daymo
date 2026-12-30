// What the task list sends to the browser and gets back. Imported by server and
// client code.
import type { Task } from "@/server/services/records";
import type { TaskPriority, TaskStatus } from "@/lib/task-values";

/** The parts of a task that the list and the dialog show. */
export type TaskView = {
  id: string;
  title: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string | null;
  /** `HH:MM` */
  dueTime: string | null;
  position: number;
  version: number;
  /** A new task that the server has not confirmed yet. */
  pending?: boolean;
};

export type TaskLists = {
  open: TaskView[];
  completed: TaskView[];
  completedTotal: number;
};

/** The lists as the server had them at `readAt`. A newer one replaces an older one. */
export type Snapshot = TaskLists & { readAt: number };

/** What the server answers to a change. */
export type TaskReply = { result: TaskResult; snapshot?: Snapshot };

export type TaskResult =
  /** `changed` is false if the task already was as asked for. */
  | { status: "ok"; task: TaskView; changed: boolean }
  | { status: "conflict"; current: TaskView }
  | { status: "not_found" }
  | { status: "invalid" };

export function toTaskView(task: Task): TaskView {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    status: task.status,
    dueDate: task.dueDate,
    dueTime: task.dueTime?.slice(0, 5) ?? null,
    position: Number(task.position),
    version: task.version,
  };
}

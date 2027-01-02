// What the task views send to the browser and get back. Imported by server and
// client code.
import type { ProjectWithCounts } from "@/server/services/projects";
import type { InvalidReason } from "@/server/services/results";
import type { ChangedVersion } from "@/server/services/history";
import type { NextOccurrence } from "@/server/services/occurrences";
import type { Task } from "@/server/services/records";
import type { TagWithCount } from "@/server/services/tags";
import type { RuleProblem } from "@/lib/recurrence/rule";
import type { TaskPriority, TaskStatus } from "@/lib/task-values";
import type { PlannedView } from "@/features/planning/types";

import type { Watcher } from "./tasks-provider";

/** The parts of a task that the lists and the dialog show. */
export type TaskView = {
  id: string;
  title: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string | null;
  /** `HH:MM` */
  dueTime: string | null;
  /** The stored rule of a repeating task, and the date it counts from. */
  recurrenceRule: string | null;
  recurrenceStart: string | null;
  projectId: string | null;
  parentId: string | null;
  /** IDs of tags. A tag that is not saved yet is `new:` and its name. */
  tags: string[];
  /** In their order. Empty for a subtask. */
  subtasks: TaskView[];
  position: number;
  /** ISO 8601. */
  createdAt: string;
  version: number;
  estimateMinutes?: number | null;
  /** ISO 8601, of a completed task. */
  completedAt?: string;
  /** The next time block of the task, else the last one. */
  planned?: PlannedView;
  /** Its blocks are on their way to tomorrow. */
  postponed?: boolean;
  /** A new task that the server has not confirmed yet. */
  pending?: boolean;
};

export type ProjectView = {
  id: string;
  name: string;
  color: string;
  position: number;
  archived: boolean;
  version: number;
  /** Open tasks at the top level. */
  openCount: number;
  /** All tasks, also completed ones and subtasks. */
  taskCount: number;
  pending?: boolean;
};

export type TagView = {
  id: string;
  name: string;
  version: number;
  taskCount: number;
  pending?: boolean;
};

export type TaskLists = {
  /** The top level of one project, of the Inbox, or of all of them. */
  open: TaskView[];
  completed: TaskView[];
  completedTotal: number;
  /** There are open tasks that the list of all tasks leaves out. */
  more?: boolean;
};

/** `inbox`, `all` or the ID of a project. */
export type ListKey = string;
export const inbox = "inbox";
/** The tasks of the Inbox and of all projects that are not archived. */
export const all = "all";
/** What matters today, see `listToday`. */
export const todayList = "today";
/** As many lists as one answer can bring. */
export const maxLists = 5;
export const listKey = (projectId: string | null): ListKey => projectId ?? inbox;

/** What every task view needs, whichever list it shows. */
export type Meta = {
  /** All projects outside the trash, in their order. */
  projects: ProjectView[];
  tags: TagView[];
  /** Open tasks in the Inbox. */
  inboxOpen: number;
  /** The time zone of the user, in which "today" is meant. */
  timeZone: string;
};

export type State = { meta: Meta; lists: Record<ListKey, TaskLists> };

/** Parts of the state as the server had them at `readAt`. A newer one replaces an older one. */
export type Snapshot = State & { readAt: number };

/** What the tasks ask of an undo, and their part of its answer. */
export type UndoAsked = { lists: ListKey[] };
export type UndoPart = { tasks?: Snapshot };

/** What the server answers to a change. */
export type TaskReply = { result: TaskResult; snapshot?: Snapshot };

export type Item = TaskView | ProjectView | TagView;

export type TaskResult =
  /**
   * `changed` is false if the item already was as asked for. `versions` are those
   * that this change counted up.
   */
  | {
      status: "ok";
      item: Item;
      changed: boolean;
      /** What an undo takes back, null if nothing was written. */
      changeId: string | null;
      versions: ChangedVersion[];
      /** After completing or reopening a repeating task, see `CompletionResult`. */
      nextOccurrence?: NextOccurrence;
      seriesEnded?: true;
      ruleUnsupported?: true;
    }
  | { status: "conflict"; current: Item }
  | { status: "not_found" }
  | { status: "invalid"; reason: InvalidReason; problem?: RuleProblem };

export function toTaskView(task: Task, subtasks: Task[] = []): TaskView {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    status: task.status,
    dueDate: task.dueDate,
    dueTime: task.dueTime?.slice(0, 5) ?? null,
    recurrenceRule: task.recurrenceRule,
    recurrenceStart: task.recurrenceStart,
    projectId: task.projectId,
    parentId: task.parentId,
    tags: task.tagIds,
    subtasks: subtasks.map((subtask) => toTaskView(subtask)),
    position: Number(task.position),
    createdAt: task.createdAt.toISOString(),
    version: task.version,
    estimateMinutes: task.estimateMinutes,
    ...(task.completedAt && { completedAt: task.completedAt.toISOString() }),
  };
}

export function toProjectView(
  project: Omit<ProjectWithCounts, "openCount" | "taskCount"> &
    Partial<Pick<ProjectWithCounts, "openCount" | "taskCount">>,
): ProjectView {
  return {
    id: project.id,
    name: project.name,
    color: project.color,
    position: Number(project.position),
    archived: !!project.archivedAt,
    version: project.version,
    openCount: project.openCount ?? 0,
    taskCount: project.taskCount ?? 0,
  };
}

export function toTagView(
  tag: Omit<TagWithCount, "taskCount"> & { taskCount?: number },
): TagView {
  return { id: tag.id, name: tag.name, version: tag.version, taskCount: tag.taskCount ?? 0 };
}

/**
 * Hears every answer to a change of a task, like `watch` of the provider, also
 * from outside it. For what has to note a change wherever it is made.
 */
export const taskListeners = new Set<Watcher>();

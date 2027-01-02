// Time blocks and due tasks as the calendar shows them: beside the events, with
// the changes that the server has not answered yet. Pure functions.
import type { BlockChange, BlockView } from "@/features/planning/types";
import type { Watcher } from "@/features/tasks/tasks-provider";
import type { ProjectView, TaskView } from "@/features/tasks/types";
import { instantOf } from "@/lib/due-date";

import { eventDays } from "./rows";
import type { CalendarSnapshot, DueTaskView, EventView } from "./types";

/** As long as a due task without an estimate is drawn. */
export const defaultDueMinutes = 30;

/**
 * A due task as an event: at its time for as long as its estimate says, else the
 * whole day. It stays on the time axis, which an entry of 24 hours would leave.
 */
export function dueEvent(task: DueTaskView, timeZone: string): EventView {
  const { id, title, version, completed, pending, dueDate, dueTime } = task;
  const base = {
    id,
    title,
    notes: "",
    version,
    occurrenceDate: null,
    changed: false,
    completed,
    pending,
    due: task,
  };
  if (!dueTime) {
    const none = { startsAt: null, endsAt: null, timezone: null };
    return { ...base, ...none, allDay: true, startDate: dueDate, endDate: dueDate };
  }
  const start = instantOf(dueDate, dueTime, timeZone).getTime();
  const minutes = Math.min(task.estimateMinutes ?? defaultDueMinutes, 24 * 60 - 1);
  const end = start + minutes * 60_000;
  return {
    ...base,
    allDay: false,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    timezone: timeZone,
    startDate: null,
    endDate: null,
  };
}

/** What the tasks need to change a task that only the calendar holds. */
const asTask = (
  values: Pick<TaskView, "id" | "title" | "status" | "version" | "projectId" | "priority"> &
    Partial<TaskView>,
): TaskView => ({
  parentId: null,
  recurrenceRule: null,
  notes: "",
  dueDate: null,
  dueTime: null,
  recurrenceStart: null,
  tags: [],
  subtasks: [],
  position: 0,
  createdAt: "",
  ...values,
});

export const taskOfBlock = (block: BlockView): TaskView =>
  asTask({
    id: block.taskId,
    title: block.title,
    status: block.completed ? "completed" : "open",
    version: block.taskVersion,
    projectId: block.projectId,
    parentId: block.parentId,
    recurrenceRule: block.recurrenceRule,
    priority: block.priority,
  });

export const taskOfDue = (task: DueTaskView): TaskView =>
  asTask({
    id: task.id,
    title: task.title,
    status: task.completed ? "completed" : "open",
    version: task.version,
    projectId: task.projectId,
    parentId: task.parent?.id ?? null,
    // The rule itself is not needed, only that there is one.
    recurrenceRule: task.repeats ? "repeats" : null,
    priority: task.priority,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    estimateMinutes: task.estimateMinutes,
  });

const projectOf = (projectId: string | null, projects: ProjectView[]) => {
  const project = projects.find((other) => other.id === projectId);
  return { projectId, projectName: project?.name ?? null, projectColor: project?.color ?? null };
};

/** A task of the lists as the calendar holds due tasks, if it has a date. */
export function toDue(task: TaskView, projects: ProjectView[]): DueTaskView[] {
  const { id, title, priority, version, dueDate, dueTime, status } = task;
  if (!dueDate) return [];
  return [
    {
      id,
      title,
      priority,
      version,
      dueDate,
      dueTime,
      estimateMinutes: task.estimateMinutes ?? null,
      completed: status === "completed",
      repeats: !!task.recurrenceRule,
      // Only the ID counts here, which ticking the parent goes by.
      ...(task.parentId && { parent: { id: task.parentId, title: "" } }),
      ...projectOf(task.projectId, projects),
    },
  ];
}

/**
 * What is pending or settled for a task: completed, open again, gone, moved to
 * tomorrow with these blocks, or changed. The values of a change that is done
 * are the whole task, those of a pending one only what differs.
 */
export type TaskMark =
  | { id: string; type: "complete" | "reopen" | "trash" }
  | { id: string; type: "postpone"; blocks: string[]; dueDate?: string }
  | { id: string; type: "update"; values: Partial<TaskView> };

/** What a change of a task says about blocks and due tasks that were read before it. */
export function markOf(change: Parameters<Watcher>[0]): TaskMark | undefined {
  switch (change.type) {
    case "complete":
    case "reopen":
    case "trash":
      return { id: change.id, type: change.type };
    case "postpone": {
      const { id, type, blocks, dueDate } = change;
      return { id, type, blocks, dueDate };
    }
    case "update":
      return { id: change.id, type: change.type, values: change.values };
  }
}

/** The due tasks with the new values of one of them, which may only now be due. */
function updated(
  tasks: DueTaskView[],
  { id, values }: Extract<TaskMark, { type: "update" }>,
  projects: ProjectView[],
): DueTaskView[] {
  const present = tasks.find((task) => task.id === id);
  // Only a whole task can be added to days that did not have it.
  if (!present) return values.createdAt ? [...tasks, ...toDue(values as TaskView, projects)] : tasks;
  const { title, priority, version, dueDate, dueTime, estimateMinutes, status, projectId } = values;
  const next = {
    ...present,
    ...(title !== undefined && { title }),
    ...(priority !== undefined && { priority }),
    ...(version !== undefined && { version }),
    ...(dueDate && { dueDate }),
    ...(dueTime !== undefined && { dueTime }),
    ...(estimateMinutes !== undefined && { estimateMinutes }),
    ...(status !== undefined && { completed: status === "completed" }),
    ...(values.recurrenceRule !== undefined && { repeats: !!values.recurrenceRule }),
    ...(projectId !== undefined && projectOf(projectId, projects)),
  };
  return tasks.flatMap((task) => {
    if (task === present) return dueDate === null ? [] : next;
    // Subtasks are in the project of their parent.
    if (task.parent?.id !== id || projectId === undefined) return task;
    return { ...task, ...projectOf(projectId, projects) };
  });
}

function withChange(blocks: BlockView[], change: BlockChange, snapshot: CalendarSnapshot) {
  const present = blocks.find((block) => block.id === change.id);
  const others = blocks.filter((block) => block.id !== change.id);
  if (change.type === "remove") return others;
  const { id, taskId, title, startsAt, endsAt } = change;
  const values = { id, taskId, title, startsAt, endsAt };
  const task = snapshot.unplanned?.tasks.find((found) => found.id === change.taskId);
  const block: BlockView = {
    completed: false,
    priority: "none",
    version: 1,
    taskVersion: task?.version ?? 1,
    parentId: null,
    recurrenceRule: null,
    projectId: task?.projectId ?? null,
    projectName: task?.projectName ?? null,
    projectColor: task?.projectColor ?? null,
    ...present,
    ...values,
    pending: true,
  };
  return [...others, block];
}

const asEvent = (block: BlockView, timeZone: string): EventView => ({
  id: block.id,
  title: block.title,
  notes: "",
  version: block.version,
  occurrenceDate: null,
  changed: false,
  completed: block.completed,
  pending: block.pending,
  allDay: false,
  startsAt: block.startsAt,
  endsAt: block.endsAt,
  timezone: timeZone,
  startDate: null,
  endDate: null,
  block,
});

/**
 * The events with the blocks and the due tasks at a time among them, and the
 * tasks that are not planned, with what is still on its way. A task with a block
 * on its due day is only shown as that block.
 */
export function withBlocks(
  snapshot: CalendarSnapshot,
  changes: BlockChange[],
  marks: TaskMark[],
  projects: ProjectView[] = [],
): CalendarSnapshot {
  let blocks = changes.reduce(
    (all, change) => withChange(all, change, snapshot),
    snapshot.blocks ?? [],
  );
  // The server says times with seconds, which it does not take back.
  let tasks = snapshot.tasks.map((task) =>
    task.dueTime ? { ...task, dueTime: task.dueTime.slice(0, 5) } : task,
  );
  for (const mark of marks) {
    const { id, type } = mark;
    if (mark.type === "postpone") {
      blocks = blocks.filter((block) => !mark.blocks.includes(block.id));
      const { dueDate } = mark;
      if (dueDate) tasks = tasks.map((task) => (task.id === id ? { ...task, dueDate } : task));
    } else if (mark.type === "update") {
      const { title, projectId } = mark.values;
      blocks = blocks.map((block) => ({
        ...block,
        ...(block.taskId === id && title !== undefined && { title }),
        ...((block.taskId === id || block.parentId === id) &&
          projectId !== undefined &&
          projectOf(projectId, projects)),
      }));
      tasks = updated(tasks, mark, projects);
    } else if (type === "trash") {
      blocks = blocks.filter((block) => block.taskId !== id && block.parentId !== id);
      tasks = tasks.filter((task) => task.id !== id && task.parent?.id !== id);
    } else {
      // Completing a task completes its subtasks with it, reopening does not,
      // but an open subtask reopens its parent.
      const completed = type === "complete";
      const parent = completed
        ? undefined
        : (tasks.find((task) => task.id === id)?.parent?.id ??
          blocks.find((block) => block.taskId === id)?.parentId);
      blocks = blocks.map((block) =>
        block.taskId === id || block.taskId === parent || (completed && block.parentId === id)
          ? { ...block, completed }
          : block,
      );
      tasks = tasks.map((task) =>
        task.id === id || task.id === parent || (completed && task.parent?.id === id)
          ? { ...task, completed }
          : task,
      );
    }
  }
  const blockEvents = blocks.map((block) => asEvent(block, snapshot.timeZone));
  const planned = blockEvents.map((event) => ({
    taskId: event.block!.taskId,
    ...eventDays(event, snapshot.timeZone),
  }));
  const due = tasks.filter(
    ({ id, dueDate }) =>
      dueDate >= snapshot.from &&
      dueDate <= snapshot.to &&
      !planned.some((block) => block.taskId === id && block.first <= dueDate && block.last >= dueDate),
  );
  // Past midnight onto the day of its block, only the block is shown there.
  const timedDue = (task: DueTaskView) => {
    const event = dueEvent(task, snapshot.timeZone);
    const { first, last } = eventDays(event, snapshot.timeZone);
    const twice = planned.some(
      (block) => block.taskId === task.id && block.first <= last && block.last >= last,
    );
    if (first === last || !twice) return event;
    const midnight = instantOf(last, "00:00", snapshot.timeZone).toISOString();
    return { ...event, endsAt: midnight } as EventView;
  };
  const added = new Set(changes.flatMap((change) => (change.type === "create" ? change.taskId : [])));
  const done = new Set(marks.flatMap(({ id, type }) => (type === "complete" || type === "trash" ? id : [])));
  const { unplanned } = snapshot;
  const waiting = unplanned?.tasks.filter((task) => !added.has(task.id) && !done.has(task.id));
  return {
    ...snapshot,
    tasks: due.filter((task) => !task.dueTime),
    events: [
      ...snapshot.events,
      ...blockEvents,
      ...due.filter((task) => task.dueTime).map(timedDue),
    ],
    ...(unplanned && {
      unplanned: {
        tasks: waiting!,
        total: unplanned.total - (unplanned.tasks.length - waiting!.length),
      },
    }),
  };
}

/** The snapshot with tasks that are new and due in its days. */
export function withDue(snapshot: CalendarSnapshot, made: DueTaskView[]): CalendarSnapshot {
  const added = made.filter(
    ({ id, dueDate }) =>
      dueDate >= snapshot.from &&
      dueDate <= snapshot.to &&
      !snapshot.tasks.some((task) => task.id === id),
  );
  return added.length ? { ...snapshot, tasks: [...snapshot.tasks, ...added] } : snapshot;
}

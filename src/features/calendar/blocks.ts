// Time blocks as the calendar shows them: beside the events, with the changes
// that the server has not answered yet. Pure functions.
import type { BlockChange, BlockView } from "@/features/planning/types";
import type { Watcher } from "@/features/tasks/tasks-provider";

import type { CalendarSnapshot, DueTaskView, EventView } from "./types";

/**
 * What is pending or settled for a task: completed, open again, gone, or moved
 * to tomorrow with these blocks.
 */
export type TaskMark =
  | { id: string; type: "complete" | "reopen" | "trash" }
  | { id: string; type: "postpone"; blocks: string[] };

/** What a change of a task says about blocks and due tasks that were read before it. */
export function markOf(change: Parameters<Watcher>[0]): TaskMark | undefined {
  switch (change.type) {
    case "complete":
    case "reopen":
    case "trash":
      return { id: change.id, type: change.type };
    case "postpone":
      return { id: change.id, type: change.type, blocks: change.blocks };
  }
}

function withChange(blocks: BlockView[], change: BlockChange, snapshot: CalendarSnapshot) {
  const present = blocks.find((block) => block.id === change.id);
  const others = blocks.filter((block) => block.id !== change.id);
  if (change.type === "remove") return others;
  const { id, taskId, title, startsAt, endsAt } = change;
  const values = { id, taskId, title, startsAt, endsAt };
  const task = snapshot.unplanned?.tasks.find((found) => found.id === change.taskId);
  const made = change.created;
  const block: BlockView = {
    completed: false,
    priority: "none",
    version: 1,
    taskVersion: task?.version ?? 1,
    parentId: null,
    recurrenceRule: null,
    projectId: made?.task.projectId ?? task?.projectId ?? null,
    projectName: made?.projectName ?? task?.projectName ?? null,
    projectColor: made?.projectColor ?? task?.projectColor ?? null,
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
 * The events with the blocks among them, and the tasks that are not planned,
 * with what is still on its way.
 */
export function withBlocks(
  snapshot: CalendarSnapshot,
  changes: BlockChange[],
  marks: TaskMark[],
): CalendarSnapshot {
  let blocks = changes.reduce(
    (all, change) => withChange(all, change, snapshot),
    snapshot.blocks ?? [],
  );
  for (const mark of marks) {
    const { id, type } = mark;
    if (mark.type === "postpone") {
      blocks = blocks.filter((block) => !mark.blocks.includes(block.id));
      continue;
    }
    blocks =
      type === "trash"
        ? blocks.filter((block) => block.taskId !== id && block.parentId !== id)
        : blocks.map((block) =>
            // Completing a task completes its subtasks with it, reopening does not.
            block.taskId === id || (type === "complete" && block.parentId === id)
              ? { ...block, completed: type === "complete" }
              : block,
          );
  }
  const planned = new Set(changes.flatMap((change) => (change.type === "create" ? change.taskId : [])));
  const done = new Set(marks.flatMap(({ id, type }) => (type === "complete" || type === "trash" ? id : [])));
  const { unplanned } = snapshot;
  const waiting = unplanned?.tasks.filter((task) => !planned.has(task.id) && !done.has(task.id));
  return {
    ...snapshot,
    events: [...snapshot.events, ...blocks.map((block) => asEvent(block, snapshot.timeZone))],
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

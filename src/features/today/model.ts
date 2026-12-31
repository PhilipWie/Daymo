// What the Today view lists, from the tasks of today and the blocks of the day.
// Pure functions. The server says which tasks belong to today, see `listToday`.
import type { BlockView } from "@/features/planning/types";
import type { TaskLists, TaskView } from "@/features/tasks/types";
import { instantOf, isOverdue, today } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { blocksToMove } from "@/lib/postpone";
import { addDays } from "@/lib/recurrence/dates";
import { taskPriorities } from "@/lib/task-values";

export type TodayRow = {
  /** With the block of today as its planned time, if it has one. */
  task: TaskView;
  /** Of a subtask that is listed by itself. */
  parent?: TaskView;
  /** Its blocks of today. */
  blocks: BlockView[];
};

type Settings = { now: Date; timeZone: string };

const startOf = ({ startsAt }: { startsAt: string }) => Date.parse(startsAt);

function rowOf(
  task: TaskView,
  all: BlockView[],
  now: Date,
  parent?: TaskView,
): TodayRow {
  const blocks = all
    .filter((block) => block.taskId === task.id)
    .sort((a, b) => startOf(a) - startOf(b));
  const block = blocks.find(({ endsAt }) => Date.parse(endsAt) > now.getTime()) ?? blocks.at(-1);
  if (!block || task.planned?.blockId === block.id) return { task, parent, blocks };
  const { id: blockId, startsAt, endsAt, version } = block;
  const planned = { blockId, startsAt, endsAt, version, more: 0 };
  return { task: { ...task, planned }, parent, blocks };
}

/** Where a row stands: overdue ones, then those with a time today, then the rest. */
function place({ task, blocks }: TodayRow, { now, timeZone }: Settings): [number, number] {
  const day = today(now, timeZone);
  const due = task.dueDate
    ? instantOf(task.dueDate, task.dueTime ?? "00:00", timeZone).getTime()
    : 0;
  if (isOverdue(task, now, timeZone)) return [0, due];
  if (blocks.length) return [1, Date.parse(task.planned!.startsAt)];
  if (task.dueTime && task.dueDate === day) return [1, due];
  return [2, 0];
}

export function todayRows(
  list: Pick<TaskLists, "open" | "completed">,
  given: BlockView[],
  settings: Settings,
): { open: TodayRow[]; done: TodayRow[] } {
  const { now, timeZone } = settings;
  const day = today(now, timeZone);
  const tomorrow = instantOf(addDays(day, 1)!, "00:00", timeZone).getTime();
  const first = instantOf(day, "00:00", timeZone).getTime();
  // Not those of yesterday, just after midnight, or one on its way to another day.
  const blocks = given.filter(
    (block) => startOf(block) < tomorrow && Date.parse(block.endsAt) > first,
  );
  const open: TodayRow[] = [];
  const done: TodayRow[] = [];
  // As `listToday` has it. `task` is as listed, so `planned` can be of another day.
  const belongs = (task: TaskView, { blocks }: TodayRow) => {
    if (task.dueDate !== null && task.dueDate <= day) return true;
    if (blocks.some(({ endsAt }) => Date.parse(endsAt) > now.getTime())) return true;
    // Only blocks that have ended: nothing later may be arranged.
    const later = task.postponed || (task.planned && startOf(task.planned) >= tomorrow);
    return blocks.length > 0 && task.dueDate === null && !later;
  };
  // Without a time it was completed just now, and the server has not said so yet.
  const doneToday = ({ completedAt }: TaskView) =>
    !completedAt || today(new Date(completedAt), timeZone) === day;

  for (const task of [...list.open, ...list.completed]) {
    const row = rowOf(task, blocks, now);
    if (task.status === "completed") {
      if (doneToday(task)) done.push(row);
    } else if (belongs(task, row)) open.push(row);
    else {
      // Only its subtasks belong to today.
      for (const subtask of task.subtasks) {
        const own = rowOf(subtask, blocks, now, task);
        if (subtask.status === "open") {
          if (belongs(subtask, own)) open.push(own);
        } else if (doneToday(subtask)) done.push(own);
      }
    }
  }

  const rank = (task: TaskView) => taskPriorities.indexOf(task.priority);
  open.sort((a, b) => {
    const [group, time] = place(a, settings);
    const [other, later] = place(b, settings);
    return (
      group - other ||
      time - later ||
      rank(b.task) - rank(a.task) ||
      a.task.createdAt.localeCompare(b.task.createdAt)
    );
  });
  return { open, done };
}

/** What "tomorrow" does with the task of a row, as `postpone` of the tasks takes it. */
export function postponementOf({ task, blocks }: TodayRow, now: Date, day: PlainDate) {
  const due = task.dueDate !== null && task.dueDate <= day;
  return {
    to: addDays(day, 1)!,
    due,
    blocks: blocks.map(({ id, version }) => ({ id, version })),
    moved: blocksToMove(blocks, { now, due }).map(({ id }) => id),
  };
}

/**
 * The minute of the day at which the half hour starts that is `x` of `width`
 * into a band from `from` to `to`. It stays within the band.
 */
export function halfHourAt(x: number, width: number, from: number, to: number): number {
  const minute = width > 0 ? from + (x / width) * (to - from) : from;
  return Math.min(Math.max(Math.floor(minute / 30) * 30, from), to - 30);
}

// Which tasks the Today view lists, and in which order. Pure functions, for the
// view and for the agent, so that both show the same day. The server says which
// tasks can belong to today, see `listToday`.
import { instantOf, isOverdue, today } from "./due-date";
import type { PlainDate } from "./format";
import { addDays } from "./recurrence/dates";
import { taskPriorities, type TaskPriority, type TaskStatus } from "./task-values";

/** What is needed of a task. Points in time are ISO 8601 strings. */
export type TodayTask<Task> = {
  id: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: PlainDate | null;
  dueTime: string | null;
  createdAt: string;
  completedAt?: string;
  /** The next time block of the task, else the last one. */
  planned?: { blockId: string; startsAt: string; endsAt: string; version: number; more: number };
  /** Its blocks are on their way to tomorrow. */
  postponed?: boolean;
  subtasks: Task[];
};

export type TodayBlock = {
  id: string;
  taskId: string;
  startsAt: string;
  endsAt: string;
  version: number;
};

export type TodayRow<Task, Block> = {
  /** With the block of today as its planned time, if it has one. */
  task: Task;
  /** Of a subtask that is listed by itself. */
  parent?: Task;
  /** Its blocks of today. */
  blocks: Block[];
};

type Settings = { now: Date; timeZone: string };

const startOf = ({ startsAt }: { startsAt: string }) => Date.parse(startsAt);

function rowOf<Task extends TodayTask<Task>, Block extends TodayBlock>(
  task: Task,
  all: Block[],
  now: Date,
  parent?: Task,
): TodayRow<Task, Block> {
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
function place<Task extends TodayTask<Task>, Block>(
  { task, blocks }: TodayRow<Task, Block>,
  { now, timeZone }: Settings,
): [number, number] {
  const day = today(now, timeZone);
  const due = task.dueDate
    ? instantOf(task.dueDate, task.dueTime ?? "00:00", timeZone).getTime()
    : 0;
  if (isOverdue(task, now, timeZone)) return [0, due];
  if (blocks.length) return [1, Date.parse(task.planned!.startsAt)];
  if (task.dueTime && task.dueDate === day) return [1, due];
  return [2, 0];
}

/** Not those of yesterday, just after midnight, or one on its way to another day. */
function blocksOfToday<Block extends TodayBlock>(given: Block[], { now, timeZone }: Settings) {
  const day = today(now, timeZone);
  const tomorrow = instantOf(addDays(day, 1)!, "00:00", timeZone).getTime();
  const first = instantOf(day, "00:00", timeZone).getTime();
  return given.filter((block) => startOf(block) < tomorrow && Date.parse(block.endsAt) > first);
}

/**
 * Whether an open task is of today, as `listToday` has it. The task is as listed,
 * so `planned` can be of another day.
 */
function belongs<Task extends TodayTask<Task>>(
  task: Task,
  { blocks }: TodayRow<Task, TodayBlock>,
  { now, timeZone }: Settings,
) {
  const day = today(now, timeZone);
  if (task.dueDate !== null && task.dueDate <= day) return true;
  if (blocks.some(({ endsAt }) => Date.parse(endsAt) > now.getTime())) return true;
  // Only blocks that have ended: nothing later may be arranged.
  const tomorrow = instantOf(addDays(day, 1)!, "00:00", timeZone).getTime();
  const later = task.postponed || (task.planned && startOf(task.planned) >= tomorrow);
  return blocks.length > 0 && task.dueDate === null && !later;
}

/** Without a time it was completed just now, and the server has not said so yet. */
const doneToday = ({ completedAt }: { completedAt?: string }, { now, timeZone }: Settings) =>
  !completedAt || today(new Date(completedAt), timeZone) === today(now, timeZone);

/**
 * The subtasks of today of these listed tasks, as rows of their own: open ones
 * and those completed today. For the list on phones, where a listed task cannot
 * be expanded. A row that is a subtask has none, so none is listed twice.
 */
export function subtaskRows<Task extends TodayTask<Task>, Block extends TodayBlock>(
  parents: TodayRow<Task, Block>[],
  given: Block[],
  settings: Settings,
): { open: TodayRow<Task, Block>[]; done: TodayRow<Task, Block>[] } {
  const blocks = blocksOfToday(given, settings);
  const open: TodayRow<Task, Block>[] = [];
  const done: TodayRow<Task, Block>[] = [];
  for (const { task: parent } of parents) {
    for (const subtask of parent.subtasks) {
      const row = rowOf(subtask, blocks, settings.now, parent);
      if (subtask.status === "open") {
        if (belongs(subtask, row, settings)) open.push(row);
      } else if (doneToday(subtask, settings)) done.push(row);
    }
  }
  return { open, done };
}

export function todayRows<Task extends TodayTask<Task>, Block extends TodayBlock>(
  list: { open: Task[]; completed: Task[] },
  given: Block[],
  settings: Settings,
): { open: TodayRow<Task, Block>[]; done: TodayRow<Task, Block>[] } {
  const { now } = settings;
  const blocks = blocksOfToday(given, settings);
  const open: TodayRow<Task, Block>[] = [];
  const done: TodayRow<Task, Block>[] = [];

  for (const task of [...list.open, ...list.completed]) {
    const row = rowOf(task, blocks, now);
    if (task.status === "completed") {
      if (doneToday(task, settings)) done.push(row);
    } else if (belongs(task, row, settings)) open.push(row);
    else {
      // Only its subtasks belong to today.
      const own = subtaskRows([row], blocks, settings);
      open.push(...own.open);
      done.push(...own.done);
    }
  }

  const rank = (task: Task) => taskPriorities.indexOf(task.priority);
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

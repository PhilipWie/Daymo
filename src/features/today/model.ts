// What the Today view does with its rows. Pure functions. Which tasks it lists is
// in `@/lib/today`, which the MCP tools use too.
import type { BlockView } from "@/features/planning/types";
import type { TaskView } from "@/features/tasks/types";
import type { PlainDate } from "@/lib/format";
import { blocksToMove } from "@/lib/postpone";
import { addDays } from "@/lib/recurrence/dates";
import type { TodayRow as Row } from "@/lib/today";

export { todayRows } from "@/lib/today";

export type TodayRow = Row<TaskView, BlockView>;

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

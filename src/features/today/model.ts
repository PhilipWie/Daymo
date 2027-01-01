// What the Today view does with its rows. Pure functions. Which tasks it lists is
// in `@/lib/today`, which the MCP tools use too.
import type { EventView } from "@/features/calendar/types";
import type { BlockView } from "@/features/planning/types";
import type { TaskView } from "@/features/tasks/types";
import { instantOf, isOverdue, today } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { blocksToMove } from "@/lib/postpone";
import { addDays } from "@/lib/recurrence/dates";
import type { TodayRow as Row } from "@/lib/today";

export { todayRows } from "@/lib/today";

export type TodayRow = Row<TaskView, BlockView>;

/** An entry of the list on phones. `at` and `until` are points in time. */
export type PhoneEntry =
  | {
      kind: "task";
      row: TodayRow;
      overdue: boolean;
      /** The date that an overdue task was due, if that was before today. */
      since?: PlainDate;
      at?: number;
    }
  | { kind: "event"; event: EventView; at?: number; until?: number };

/**
 * Tasks and events in one list: overdue tasks, then all-day events and tasks
 * without a time, then the rest by time. `rows` are the open ones of `todayRows`,
 * whose order decides between equals. Events that are over are left out, and so
 * are time blocks, which belong to the row of their task.
 */
export function phoneEntries(
  rows: TodayRow[],
  events: EventView[],
  { now, timeZone }: { now: Date; timeZone: string },
): PhoneEntry[] {
  const day = today(now, timeZone);
  const midnight = (date: PlainDate) => instantOf(date, "00:00", timeZone).getTime();
  const first = midnight(day);
  const tomorrow = midnight(addDays(day, 1)!);
  const overdue: PhoneEntry[] = [];
  const untimed: PhoneEntry[] = [];
  const timed: (PhoneEntry & { at: number })[] = [];
  const untimedTasks: PhoneEntry[] = [];

  for (const row of rows) {
    const { task, blocks } = row;
    const block = blocks.find(({ endsAt }) => Date.parse(endsAt) > now.getTime());
    const at = block
      ? Date.parse(block.startsAt)
      : task.dueTime && task.dueDate === day
        ? instantOf(day, task.dueTime, timeZone).getTime()
        : undefined;
    const entry = { kind: "task" as const, row, overdue: false };
    if (isOverdue(task, now, timeZone)) {
      const since = task.dueDate! < day ? task.dueDate! : undefined;
      overdue.push({ ...entry, overdue: true, since, at });
    } else if (at === undefined) untimedTasks.push(entry);
    else timed.push({ ...entry, at });
  }

  for (const event of events) {
    if (event.block) continue;
    const entry = { kind: "event" as const, event };
    if (event.allDay) {
      if (event.startDate <= day && event.endDate >= day) untimed.push(entry);
      continue;
    }
    const start = Date.parse(event.startsAt);
    const end = Date.parse(event.endsAt);
    if (end <= now.getTime() || start >= tomorrow) continue;
    // One from an earlier day has no time today, only perhaps an end.
    if (start < first) untimed.push({ ...entry, until: end < tomorrow ? end : undefined });
    else timed.push({ ...entry, at: start });
  }

  timed.sort((a, b) => a.at - b.at);
  return [...overdue, ...untimed, ...untimedTasks, ...timed];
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

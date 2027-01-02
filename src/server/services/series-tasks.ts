// One date of a series. It becomes a task of its own as soon as something happens
// to only it, and the series then skips the date. Everything here runs inside the
// action of the caller and writes only through its `Change`.
import { and, asc, desc, eq, gt, sql, type SQL } from "drizzle-orm";

import { instantOf, today } from "../../lib/due-date";
import type { PlainDate } from "../../lib/format";
import { addDays, daysBetween, lastDate } from "../../lib/recurrence/dates";
import { formatRule, parseRule } from "../../lib/recurrence/rule";
import {
  isCalculable,
  isDateOfSeries,
  isDone,
  latestDate,
  nextDate,
  shownDate,
  type Series,
} from "../../lib/series";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { tasks } from "../db/schema";

import type { Author } from "./actor";
import type { Change } from "./change";
import { positionIn } from "./position";
import { loadItem, notTrashed, selectTasks, type Reader, type Task } from "./records";
import { readTimeZone } from "./user-settings";

/** The task that one date of a series is, if it became one. */
export type Occurrence = { id: string; date: PlainDate };

/** What `lib/series` reads of a task, or null for a task that does not repeat. */
type SeriesColumns = Pick<
  Task,
  | "recurrenceRule"
  | "recurrenceStart"
  | "dueDate" | "lastDate"
  | "skippedDates"
  | "doneBefore"
  | "status"
>;

export function seriesOf(task: SeriesColumns): Series | null {
  const { recurrenceRule: rule, recurrenceStart: start, dueDate, skippedDates } = task;
  if (!rule || !start || !dueDate) return null;
  const completed = task.status === "completed";
  const spanDays = task.lastDate ? daysBetween(dueDate, task.lastDate) : 0;
  return { rule, start, dueDate, skippedDates, doneBefore: task.doneBefore, completed, spanDays };
}

export const userToday = async (by: Author, read: Reader, now = new Date()) =>
  today(now, await readTimeZone(by, read));

/** A list shows a series once. Both are missing for any other task. */
export type ListDates = {
  shownDate?: PlainDate;
  /** What is shown once that date is completed, null if the series ends with it. */
  nextShownDate?: PlainDate | null;
};

export function listDates(task: SeriesColumns, day: PlainDate): ListDates {
  const series = seriesOf(task);
  if (!series) return {};
  const shown = shownDate(series, day);
  const skippedDates = [...series.skippedDates, shown];
  // As `takeOut` moves the first open date when this one is completed.
  const after = { ...series, skippedDates };
  let passed = shown === series.dueDate || (shown > series.dueDate && shown <= day);
  const following = passed ? nextDate(after, addDays(shown, 1)) : null;
  if (passed && !following && shown !== series.dueDate) {
    passed = nextDate(after, series.dueDate) === null;
  }
  const dueDate = passed ? following : series.dueDate;
  const next = dueDate && shownDate({ ...after, dueDate }, day);
  return { shownDate: shown, nextShownDate: series.completed ? null : next };
}

const shift = (date: PlainDate | null, days: number) =>
  date && (addDays(date, days) ?? lastDate);

/** The task of the date, one outside the trash first. */
export async function occurrenceTask(read: Reader, seriesId: string, date: PlainDate) {
  const [found] = await selectTasks(
    read,
    and(eq(tasks.seriesId, seriesId), eq(tasks.occurrenceDate, date)),
    sql`${tasks.deletedAt} is not null`,
    desc(tasks.createdAt),
    desc(tasks.id),
  );
  return found;
}

export type Target =
  /** It is a task of its own, outside the trash. */
  | { is: "task"; task: Task }
  /** Left out, or in the trash. */
  | { is: "gone" }
  /** Still a date of the series. `done` if it counts as completed. */
  | { is: "date"; done: boolean }
  | { is: "no_date" };

/** What the date of a series is now. */
export async function targetOf(read: Reader, task: Task, date: PlainDate): Promise<Target> {
  const series = seriesOf(task)!;
  const own = await occurrenceTask(read, task.id, date);
  if (task.skippedDates.includes(date)) {
    return own && !own.deletedAt ? { is: "task", task: own } : { is: "gone" };
  }
  if (!isDateOfSeries(series, date)) return { is: "no_date" };
  return { is: "date", done: isDone(series, date) };
}

/** The values of the task that the date would be, before anything is changed. */
export function asTask(series: Task, date: PlainDate) {
  const days = daysBetween(series.dueDate!, date);
  return { ...series, dueDate: date, lastDate: shift(series.lastDate, days) };
}

const subtasksOf = (read: Reader, id: string) =>
  selectTasks(
    read,
    and(eq(tasks.parentId, id), notTrashed(tasks)),
    asc(tasks.position),
    asc(tasks.id),
  );

/**
 * Takes the date out of the series. Its first open date moves on if it was this
 * one, or if a later one that is not after today is completed, which also leaves
 * what is before it. A date to come is only skipped. Without any open date left
 * the series is completed.
 */
export async function takeOut(
  change: Change,
  series: Task,
  date: PlainDate,
  { completing = false, today: day }: { completing?: boolean; today?: PlainDate } = {},
) {
  const skippedDates = [...new Set([...series.skippedDates, date])].sort();
  const dueDate = series.dueDate!;
  const after = { ...seriesOf(series)!, skippedDates };
  let passed = date === dueDate || (completing && date > dueDate && !!day && date <= day);
  const next = passed ? nextDate(after, addDays(date, 1)) : null;
  // Nothing follows, but earlier dates are still open.
  if (passed && !next && date !== dueDate) passed = nextDate(after, dueDate) === null;
  // A completed series only loses the date.
  if (!passed || series.status === "completed") {
    await change.update("update", "task", [series.id], { skippedDates });
    return { ended: false };
  }
  const moved = next ?? date;
  const days = daysBetween(dueDate, moved);
  await change.update(next ? "update" : "complete", "task", [series.id], {
    skippedDates,
    dueDate: moved,
    lastDate: shift(series.lastDate, days),
    ...(!next && { status: "completed" as const, completedAt: change.now }),
  });

  // The subtasks begin anew. Without a further date they are done with it.
  for (const subtask of await subtasksOf(change.read, series.id)) {
    if (!next) {
      if (subtask.status === "open") {
        await change.update("complete", "task", [subtask.id], {
          status: "completed",
          completedAt: change.now,
        });
      }
      continue;
    }
    await change.update("update", "task", [subtask.id], {
      status: "open",
      completedAt: null,
      dueDate: shift(subtask.dueDate, days),
      lastDate: shift(subtask.lastDate, days),
    });
  }
  return { ended: !next };
}

/**
 * Makes the date a task of its own, with copies of the subtasks, and takes it out
 * of the series. `done` completes it now, else it is completed if the series says
 * so.
 */
export async function detach(
  by: Author,
  change: Change,
  series: Task,
  date: PlainDate,
  how: { action: "complete" | "update" | "trash"; open?: boolean },
) {
  const { action } = how;
  const { read } = change;
  const completing = action === "complete";
  const counted = !how.open && isDone(seriesOf(series)!, date);
  const zone = parseTimeZone(await readTimeZone(by, read)) ?? defaultTimeZone;
  const completedAt = completing
    ? change.now
    : counted
      ? instantOf(date, "00:00", zone)
      : null;
  const trashed = action === "trash" ? { deletedAt: change.now } : {};
  const days = daysBetween(series.dueDate!, date);
  const { title, notes, priority, projectId, estimateMinutes, dueTime, position } = series;
  const id = await change.insert(
    "task",
    {
      title,
      notes,
      priority,
      projectId,
      estimateMinutes,
      dueTime,
      position,
      dueDate: date,
      lastDate: shift(series.lastDate, days),
      seriesId: series.id,
      occurrenceDate: date,
      status: completedAt ? "completed" : "open",
      completedAt,
      ...trashed,
    },
    action,
  );
  await change.setTaskTags(action, id, series.tagIds);

  // The first open date has what is ticked already, any other one nothing.
  const current = date === series.dueDate;
  for (const source of await subtasksOf(read, series.id)) {
    const ticked = current && source.status === "completed" ? source.completedAt : null;
    const at = completedAt ? (source.completedAt ?? completedAt) : ticked;
    const copy = await change.insert(
      "task",
      {
        title: source.title,
        notes: source.notes,
        priority: source.priority,
        projectId: source.projectId,
        estimateMinutes: source.estimateMinutes,
        dueTime: source.dueTime,
        position: source.position,
        parentId: id,
        dueDate: shift(source.dueDate, days),
        lastDate: shift(source.lastDate, days),
        status: at ? "completed" : "open",
        completedAt: at,
        ...(action === "trash" && { ...trashed, trashedWith: id }),
      },
      action,
    );
    await change.setTaskTags(action, copy, source.tagIds);
  }
  const { ended } = await takeOut(change, series, date, {
    completing,
    today: completing ? await userToday(by, read) : undefined,
  });
  return { task: (await loadItem(read, "task", id))!, ended };
}

/**
 * Before a series begins anew at `from`: the dates before it that count as done
 * stay, as a completed series of their own that ends there.
 */
export async function keepDonePast(change: Change, series: Task, from: PlainDate) {
  const old = seriesOf(series);
  if (!old || !isCalculable(old.rule) || !old.doneBefore || old.doneBefore <= old.start) return;
  const parsed = parseRule(old.rule);
  // The first open date may still be running, and is not done with that.
  const before = [old.doneBefore, from, old.dueDate].sort()[0]!;
  const end = addDays(before, -1);
  const skipped = new Set(old.skippedDates);
  const last = end && latestDate(old, old.start, end, (date) => !skipped.has(date));
  // Without such a date there is nothing to keep.
  if (!("rule" in parsed) || !last) return;
  const { title, notes, priority, projectId, estimateMinutes, dueTime, position } = series;
  const id = await change.insert("task", {
    title,
    notes,
    priority,
    projectId,
    estimateMinutes,
    dueTime,
    position,
    dueDate: last,
    lastDate: shift(series.lastDate, daysBetween(series.dueDate!, last)),
    recurrenceRule: formatRule({ ...parsed.rule, count: null, until: last }),
    recurrenceStart: old.start,
    skippedDates: old.skippedDates.filter((date) => date < last),
    doneBefore: old.doneBefore,
    status: "completed",
    // Then, so that it is not among what was done today.
    completedAt: new Date(`${last}T12:00:00Z`),
  });
  await change.setTaskTags("create", id, series.tagIds);
}

/** The date of a trashed or restored task is never shown by its series too. */
export async function keepSkipped(change: Change, task: Task) {
  const { seriesId, occurrenceDate: date } = task;
  if (!seriesId || !date) return;
  const series = await loadItem(change.read, "task", seriesId);
  const found = series && seriesOf(series);
  if (!series || !found || series.deletedAt || found.skippedDates.includes(date)) return;
  if (!isCalculable(found.rule) || !isDateOfSeries(found, date)) return;
  await takeOut(change, series, date);
}

/**
 * Items of a series share its position, so there is no room between them. Before
 * something is placed after `anchorId`, this moves the items that share its
 * position behind it a little further back.
 */
export async function separateTies(
  change: Change,
  list: SQL | undefined,
  anchorId: string,
  movingId: string,
) {
  const anchor = await loadItem(change.read, "task", anchorId);
  if (!anchor) return;
  const tied = await change.read
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(list, notTrashed(tasks), eq(tasks.position, anchor.position), gt(tasks.id, anchorId)),
    )
    .orderBy(asc(tasks.id));
  let after = anchorId;
  for (const { id } of tied) {
    if (id === movingId) continue;
    const position = await positionIn(change.read, tasks, list, { id, after });
    if (position === null) return;
    await change.update("move", "task", [id], { position });
    after = id;
  }
}

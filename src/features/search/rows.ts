// The rows of the results. A row stays where it is until the next search, also
// when a change means that it no longer matches, so that nothing jumps away
// under the cursor. It then says so. Pure functions.
import { onDate } from "@/features/tasks/dates";
import type { Change } from "@/features/tasks/state";
import type { TaskView } from "@/features/tasks/types";

import type { Dropped, RecheckReply, TaskHit } from "./types";

export type Row = {
  hit: TaskHit;
  /** The search still finds it. */
  matches: boolean;
  /** In the trash now. */
  gone: boolean;
  /** A change got no answer, and the server has not been asked since. */
  unsure: boolean;
};

export const toRow = (hit: TaskHit): Row => ({ hit, matches: true, gone: false, unsure: false });

/** A further page. What is on screen already keeps its place. */
export function append(rows: Row[], items: TaskHit[]): Row[] {
  const fresh = new Map(items.map((hit) => [hit.id, hit]));
  const known = rows.map((row) => {
    const hit = fresh.get(row.hit.id);
    return hit ? toRow(hit) : row;
  });
  const shown = new Set(rows.map((row) => row.hit.id));
  return [...known, ...items.filter((hit) => !shown.has(hit.id)).map(toRow)];
}

/** How a row looks with a change, before the server has answered or been asked. */
export function applyToRows(rows: Row[], change: Change): Row[] {
  const parentOf = (id: string) => rows.find((row) => row.hit.id === id)?.hit.parent?.id;
  return rows.map((row) => {
    const { hit } = row;
    const set = (values: Partial<TaskHit>) => ({ ...row, hit: { ...hit, ...values } });
    // A series loses that date, and shows the next one. Its other values are of
    // all dates, and what the date became comes with the check.
    if ("occurrenceDate" in change && change.occurrenceDate && hit.id === change.id) {
      const passed = change.type === "complete" || change.type === "trash";
      if (!passed || hit.shownDate !== change.occurrenceDate) return row;
      const { nextShownDate: next } = hit;
      if (next) return set({ shownDate: next, nextShownDate: undefined });
      return next === null && change.type === "complete" ? set({ status: "completed" }) : row;
    }
    switch (change.type) {
      case "complete":
        // Its subtasks too.
        return hit.id === change.id || hit.parent?.id === change.id
          ? set({ status: "completed" })
          : row;
      case "reopen":
        return hit.id === change.id || hit.id === parentOf(change.id)
          ? set({ status: "open" })
          : row;
      case "create":
        // An open subtask reopens its parent.
        return hit.id === change.task.parentId ? set({ status: "open" }) : row;
      case "update": {
        const { title, priority, dueDate, dueTime, projectId, tags } = change.values;
        const { recurrenceRule, recurrenceStart, lastDate } = change.values;
        if (hit.id === change.id) {
          return set({
            ...(title !== undefined && { title }),
            ...(priority !== undefined && { priority }),
            // Only the server knows what a series shows after that.
            ...(dueDate !== undefined && { dueDate, shownDate: undefined }),
            ...(lastDate !== undefined && { lastDate }),
            ...(dueTime !== undefined && { dueTime }),
            ...(recurrenceRule !== undefined && { recurrenceRule }),
            ...(recurrenceStart !== undefined && { recurrenceStart }),
            ...(projectId !== undefined && { projectId }),
            ...(tags !== undefined && { tagIds: tags }),
          });
        }
        if (hit.parent?.id !== change.id) return row;
        return set({
          parent: { id: change.id, title: title ?? hit.parent.title },
          ...(projectId !== undefined && { projectId }),
        });
      }
      case "trash":
        return hit.id === change.id || hit.parent?.id === change.id
          ? { ...row, gone: true }
          : row;
      case "project-trash":
        return hit.projectId === change.id ? { ...row, gone: true } : row;
      default:
        return row;
    }
  });
}

/** The tasks that a change can have touched, to ask the server about. */
export function affectedBy(rows: Row[], change: Change): string[] {
  const ids = (matches: (hit: TaskHit) => boolean) =>
    rows.filter((row) => matches(row.hit)).map((row) => row.hit.id);
  switch (change.type) {
    case "create":
      return change.task.parentId
        ? [change.task.parentId, ...ids((hit) => hit.parent?.id === change.task.parentId)]
        : [change.task.id];
    case "complete":
    case "reopen":
    case "update":
    case "trash": {
      const parent = rows.find((row) => row.hit.id === change.id)?.hit.parent?.id;
      return [
        change.id,
        ...(parent ? [parent] : []),
        ...ids((hit) => hit.parent?.id === change.id),
      ];
    }
    case "project-trash":
      return ids((hit) => hit.projectId === change.id);
    case "tag-delete":
      return ids((hit) => hit.tagIds.includes(change.id));
    default:
      // Order and names do not change what is found. Rows take names from the
      // projects and tags.
      return [];
  }
}

/**
 * The task that a date of a series became, as an answer names it, and its
 * subtasks, as far as they are on screen: completing or reopening changed them too.
 */
export const occurrenceRows = (rows: Row[], id: string | undefined) =>
  id
    ? rows.filter((row) => row.hit.id === id || row.hit.parent?.id === id).map((row) => row.hit.id)
    : [];

/**
 * Whether the search finds more than the rows on screen, such as the next
 * occurrence of a task that was just completed here.
 */
export const hasMore = (rows: Row[], total: number) =>
  total > rows.filter((row) => row.matches && !row.gone).length;

/**
 * Whether there is a further page after a check of the rows. The check never
 * takes it away: only a page or a new search says that there is nothing more.
 */
export const moreAfterRecheck = (more: boolean, rows: Row[], total: number) =>
  more || hasMore(rows, total);

/**
 * The projects or tags that the search leaves out are others than for the rows on
 * screen, such as one that is gone since, or back after an undo: the search is
 * another one now.
 */
export const filtersChanged = (now: Dropped, before: Dropped) =>
  now.projects !== before.projects || now.tags !== before.tags;

/**
 * The rows to ask about after a change that touched `ids`. If nothing says which
 * other rows it changed, as after an undo, or a reopening without answer, which
 * may have taken back the next occurrence: then `all` of them, up to `limit`.
 */
export function toAsk(rows: Row[], ids: string[], all: boolean, limit: number) {
  if (!all) return ids;
  return [...new Set([...ids, ...rows.map((row) => row.hit.id)])].slice(0, limit);
}

/** An entry of the history: its mark, if the view gave it one, and its search. */
export type Entry = { query: string; mark: unknown };

/**
 * Whether going back or forward stayed with the search on screen, as when it only
 * closed a dialog, whose entry has the mark and the search of the one below. Two
 * entries can have the same search, after typing replaced one.
 */
export const sameEntry = (before: Entry | null, now: Entry) =>
  before?.query === now.query && before.mark === now.mark;

/**
 * The rows of `ids` as the server has them now. Of the tasks just `created`, the
 * ones that the search finds come first, where they are seen.
 */
export function applyRecheck(
  rows: Row[],
  ids: string[],
  reply: RecheckReply,
  created: ReadonlySet<string> = new Set(),
): Row[] {
  const asked = new Set(ids);
  const matching = new Set(reply.matching);
  const hits = new Map(reply.items.map((hit) => [hit.id, hit]));
  const shown = new Set(rows.map((row) => row.hit.id));
  const added = reply.items.filter(
    ({ id }) => asked.has(id) && created.has(id) && matching.has(id) && !shown.has(id),
  );
  const known = rows.map((row) => {
    const { id } = row.hit;
    if (!asked.has(id)) return row;
    const hit = hits.get(id);
    return hit
      ? { hit, matches: matching.has(id), gone: false, unsure: false }
      : { ...row, matches: false, gone: true, unsure: false };
  });
  return [...added.map(toRow), ...known];
}

/** For the task row of the lists. Notes and subtasks are not part of a result. */
export function toView({ hit, gone }: Row): TaskView {
  const view: TaskView = {
    id: hit.id,
    title: hit.title,
    notes: "",
    priority: hit.priority,
    status: hit.status,
    dueDate: hit.dueDate,
    dueTime: hit.dueTime?.slice(0, 5) ?? null,
    recurrenceRule: hit.recurrenceRule,
    recurrenceStart: hit.recurrenceStart,
    projectId: hit.projectId,
    parentId: hit.parent?.id ?? null,
    tags: hit.tagIds,
    subtasks: [],
    position: 0,
    createdAt: "",
    version: hit.version,
    // Nothing can be done with a task in the trash.
    pending: gone || undefined,
    lastDate: hit.lastDate,
  };
  if (!hit.shownDate) return view;
  return { ...onDate(view, hit.shownDate), nextDate: hit.nextShownDate };
}

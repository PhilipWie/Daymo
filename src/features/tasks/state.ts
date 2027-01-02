// The lists as the browser holds them: the newest of the server, and how a
// change looks before the server has answered. Pure functions.
import { defaultTimeZone } from "@/lib/time-zone";

import { onDate } from "./dates";
import {
  all,
  inbox,
  listKey,
  todayList,
  type ListKey,
  type Meta,
  type ProjectView,
  type Snapshot,
  type State,
  type TagView,
  type TaskLists,
  type TaskView,
} from "./types";

export type Stamped<T> = T & { readAt: number };

export type Store = {
  meta: Stamped<Meta> | null;
  lists: Record<ListKey, Stamped<TaskLists>>;
};

export const emptyStore: Store = { meta: null, lists: {} };

/** Takes every part of the snapshot that is at least as new as what is stored. */
export function merge(store: Store, snapshot: Snapshot): Store {
  const { readAt } = snapshot;
  const newer = (old: { readAt: number } | null | undefined) => !old || readAt > old.readAt;
  const lists = { ...store.lists };
  let changed = false;
  for (const [key, list] of Object.entries(snapshot.lists)) {
    if (!newer(lists[key])) continue;
    lists[key] = { ...list, readAt };
    changed = true;
  }
  if (newer(store.meta)) return { meta: { ...snapshot.meta, readAt }, lists };
  return changed ? { meta: store.meta, lists } : store;
}

export type Change =
  /** A task, or a subtask if it has a parent. */
  | { type: "create"; task: TaskView }
  /** With `occurrenceDate` only that date of a series. */
  | { type: "update"; id: string; values: Partial<TaskView>; occurrenceDate?: string }
  | { type: "complete" | "reopen" | "trash"; id: string; occurrenceDate?: string }
  /** `after` is the sibling before it now, `null` for the first place. */
  | { type: "reorder"; id: string; after: string | null }
  | { type: "project-create"; project: ProjectView }
  | { type: "project-update"; id: string; values: Partial<ProjectView> }
  | { type: "project-reorder"; id: string; after: string | null }
  | { type: "project-trash"; id: string }
  | { type: "tag-create"; tag: TagView }
  | { type: "tag-update"; id: string; values: Partial<TagView> }
  | { type: "tag-delete"; id: string };

/** A task or subtask in the lists, with its parent. */
export function findTask(
  lists: State["lists"],
  id: string,
): { task: TaskView; parent?: TaskView; key: ListKey } | undefined {
  for (const [key, list] of Object.entries(lists)) {
    for (const task of [...list.open, ...list.completed]) {
      if (task.id === id) return { task, key };
      const subtask = task.subtasks.find((other) => other.id === id);
      if (subtask) return { task: subtask, parent: task, key };
    }
  }
}

/** The list with `id` moved behind `after`, or unchanged if one of them is missing. */
export function placeAfter<T extends { id: string }>(
  list: T[],
  id: string,
  after: string | null,
): T[] {
  const item = list.find((other) => other.id === id);
  const rest = list.filter((other) => other !== item);
  const index = after === null ? 0 : rest.findIndex((other) => other.id === after) + 1;
  if (!item || (after !== null && index === 0)) return list;
  return [...rest.slice(0, index), item, ...rest.slice(index)];
}

/** Where an item at `index` goes when it moves one up or down, as `after` of a change. */
export const moveTarget = (ids: string[], index: number, by: -1 | 1): string | null =>
  by < 0 ? (ids[index - 2] ?? null) : ids[index + 1]!;

const byPosition = (a: TaskView, b: TaskView) => a.position - b.position;

/**
 * Takes the top-level task `before` out of its list and puts `after` into the
 * list where it belongs now, with the counts. Without `before` it is new, without
 * `after` it is gone.
 */
function replaceTask(state: State, before?: TaskView, after?: TaskView): State {
  const lists = { ...state.lists };
  let { meta } = state;

  function count(task: TaskView, by: 1 | -1) {
    const open = task.status === "open" ? by : 0;
    if (task.projectId === null) meta = { ...meta, inboxOpen: meta.inboxOpen + open };
    else {
      meta = {
        ...meta,
        projects: meta.projects.map((project) =>
          project.id === task.projectId
            ? {
                ...project,
                openCount: project.openCount + open,
                taskCount: project.taskCount + by * (1 + task.subtasks.length),
              }
            : project,
        ),
      };
    }
  }

  const from = before && listKey(before.projectId);
  const to = after && listKey(after.projectId);
  // The list of all tasks leaves out archived projects.
  const inAll = (task?: TaskView) =>
    !!task &&
    (task.projectId === null ||
      meta.projects.some((project) => project.id === task.projectId && !project.archived));
  if (before) count(before, -1);
  if (after) count(after, 1);

  const id = (before ?? after)!.id;
  for (const key of new Set([from, to, all, todayList])) {
    const list = key === undefined ? undefined : lists[key];
    if (!list) continue;
    const next = { ...list };
    for (const section of ["open", "completed"] as const) {
      const other = section === "open" ? "completed" : "open";
      // Lists read at different times can disagree with `before`.
      const contained = list[section].some((task) => task.id === id);
      // Only the server says which tasks belong to today. They stay until then.
      const today = key === todayList;
      const inToday = today && (contained || list[other].some((task) => task.id === id));
      const had = today
        ? contained
        : (key === all ? inAll(before) : key === from) && before?.status === section;
      const has = today
        ? inToday && after?.status === section
        : (key === all ? inAll(after) : key === to) && after?.status === section;
      if (has && contained) {
        next[section] = next[section].map((task) => (task.id === id ? after! : task));
      } else if (has && (!had || list[other].some((task) => task.id === id))) {
        next[section] =
          section === "open" ? [...next.open, after!].sort(byPosition) : [after!, ...next.completed];
      } else if (!has && contained) {
        next[section] = next[section].filter((task) => task.id !== id);
      }
      if (section === "completed") next.completedTotal += Number(has) - Number(had || contained);
    }
    lists[key!] = next;
  }
  return { meta, lists };
}

const reopened = (task: TaskView): TaskView => ({ ...task, status: "open" });

const done = (task: TaskView): TaskView => ({
  ...task,
  status: "completed",
  subtasks: task.subtasks.map((subtask) => ({ ...subtask, status: "completed" })),
});

/**
 * A series that loses the date: it shows the next one, with its subtasks open
 * again. `completing` also says that it may end with it.
 */
function without(task: TaskView, date: string, completing: boolean): TaskView {
  const dueDates = task.dueDates?.filter((other) => other !== date);
  const rest = { ...task, ...(dueDates && { dueDates }) };
  if (task.dueDate !== date) return rest;
  if (task.nextDate === null) return completing ? done(rest) : rest;
  if (!task.nextDate) return rest;
  return {
    ...onDate(rest, task.nextDate),
    nextDate: undefined,
    subtasks: rest.subtasks.map(reopened),
  };
}

/** The values of an update, as the server will apply them to the days. */
function updated(task: TaskView, values: Partial<TaskView>): TaskView {
  const moved = values.dueDate && task.dueDate ? onDate(task, values.dueDate) : task;
  const next = { ...moved, ...values };
  // Whole days replace a time, and a time or no date the whole days.
  if (values.dueTime || next.dueDate === null) next.lastDate = null;
  if (values.lastDate && values.dueTime === undefined) next.dueTime = null;
  return next;
}

function applyTaskChange(
  state: State,
  change: Extract<Change, { type: "create" | "update" | "complete" | "reopen" | "trash" }>,
): State {
  if (change.type === "create") {
    const { task } = change;
    // The server may have it already, with the same ID.
    if (findTask(state.lists, task.id)) return state;
    if (!task.parentId) return replaceTask(state, undefined, task);
    const parent = findTask(state.lists, task.parentId)?.task;
    if (!parent) return state;
    // An open subtask reopens its parent.
    const next = { ...parent, subtasks: [...parent.subtasks, task] };
    return replaceTask(state, parent, reopened(next));
  }

  const found = findTask(state.lists, change.id);
  if (!found) return state;
  const { task, parent } = found;
  // A date of a series that becomes a task of its own, which only the server has.
  const date = change.occurrenceDate;

  const next = (): TaskView | undefined => {
    switch (change.type) {
      case "update": {
        const { values } = change;
        if (date) {
          const moved = values.dueDate !== undefined && values.dueDate !== date;
          return moved ? without(task, date, false) : task;
        }
        const result = updated(task, values);
        const { projectId } = result;
        return {
          ...result,
          // Subtasks are in the project of their parent.
          subtasks: result.subtasks.map((subtask) => ({ ...subtask, projectId })),
        };
      }
      case "complete":
        if (date) return without(task, date, true);
        // Completes its open subtasks too.
        return task.status === "completed" ? task : done(task);
      case "reopen":
        return date || task.status === "open" ? task : reopened(task);
      case "trash":
        return date ? without(task, date, false) : undefined;
    }
  };
  const after = next();
  if (after === task) return state;
  if (!parent) return replaceTask(state, task, after);

  const subtasks = parent.subtasks.flatMap((other) =>
    other.id === task.id ? (after ? [after] : []) : [other],
  );
  const result = { ...parent, subtasks };
  return replaceTask(state, parent, change.type === "reopen" ? reopened(result) : result);
}

function withProjects(state: State, change: (projects: ProjectView[]) => ProjectView[]): State {
  return { ...state, meta: { ...state.meta, projects: change(state.meta.projects) } };
}

function withTags(state: State, change: (tags: TagView[]) => TagView[]): State {
  return { ...state, meta: { ...state.meta, tags: change(state.meta.tags) } };
}

export function applyChange(state: State, change: Change): State {
  switch (change.type) {
    case "reorder": {
      const found = findTask(state.lists, change.id);
      if (!found) return state;
      const { task, parent } = found;
      const place = (tasks: TaskView[]) => placeAfter(tasks, change.id, change.after);
      if (!parent) {
        // The list of all tasks has no order of its own.
        const key = listKey(task.projectId);
        const list = state.lists[key];
        if (!list) return state;
        return { ...state, lists: { ...state.lists, [key]: { ...list, open: place(list.open) } } };
      }
      return replaceTask(state, parent, { ...parent, subtasks: place(parent.subtasks) });
    }
    case "project-create":
      return withProjects(state, (projects) =>
        projects.some((project) => project.id === change.project.id)
          ? projects
          : [...projects, change.project],
      );
    case "project-update":
      return withProjects(state, (projects) =>
        projects.map((project) =>
          project.id === change.id ? { ...project, ...change.values } : project,
        ),
      );
    case "project-reorder":
      return withProjects(state, (projects) => placeAfter(projects, change.id, change.after));
    case "project-trash":
      return withProjects(state, (projects) =>
        projects.filter((project) => project.id !== change.id),
      );
    case "tag-create":
      return withTags(state, (tags) => [...tags, change.tag]);
    case "tag-update":
      return withTags(state, (tags) =>
        tags.map((tag) => (tag.id === change.id ? { ...tag, ...change.values } : tag)),
      );
    case "tag-delete":
      // Rows and the dialog leave out tags that do not exist.
      return withTags(state, (tags) => tags.filter((tag) => tag.id !== change.id));
    default:
      return applyTaskChange(state, change);
  }
}

/**
 * A task that no list has, such as a completed one behind the newest, with a
 * change of it or of its subtasks. Unchanged if the change is about something
 * else.
 */
export function followTask(task: TaskView, change: Change): TaskView {
  const list: TaskLists = { open: [], completed: [], completedTotal: 0 };
  list[task.status === "open" ? "open" : "completed"] = [task];
  const state: State = {
    meta: { projects: [], tags: [], inboxOpen: 0, timeZone: defaultTimeZone },
    lists: { [listKey(task.projectId)]: list },
  };
  // A change that moves it elsewhere takes it out: keep what there was.
  return findTask(applyChange(state, change).lists, task.id)?.task ?? task;
}

/** The stored and the rendered parts, newest first, with the pending changes. */
export function view(store: Store, rendered: Snapshot | null, pending: Change[]): State {
  const merged = rendered ? merge(store, rendered) : store;
  const state: State = {
    meta: merged.meta ?? { projects: [], tags: [], inboxOpen: 0, timeZone: defaultTimeZone },
    // Newest first: a task that two lists hold is taken from the newer one.
    lists: Object.fromEntries(
      Object.entries(merged.lists).sort(([, a], [, b]) => b.readAt - a.readAt),
    ),
  };
  return pending.reduce(applyChange, state);
}

/** The list to show for a key, empty if it has not arrived. */
export const listOf = (state: State, key: ListKey = inbox): TaskLists =>
  state.lists[key] ?? { open: [], completed: [], completedTotal: 0 };

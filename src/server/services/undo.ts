// Takes back one change, completely or not at all. It writes back only the
// fields that the change had modified, as a change of its own.
import { and, asc, eq, getTableColumns, type SQL } from "drizzle-orm";

import { itemIdSchema } from "../../lib/task-input";
import type { AuditAction, AuditedEntity } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { auditLog, projects, tasks, taskTags } from "../db/schema";

import { runChange, type Author, type Change } from "./change";
import { shower } from "./history-values";
import { statesOf } from "./item-states";
import { positionIn, positionNear } from "./position";
import { isAnyOf, loadItems, notTrashed, tagNamed, taskList, type Reader } from "./records";
import { notFound, ok, parse, type Invalid, type NotFound } from "./results";
import {
  conflictsOf,
  differences,
  isWholeItem,
  obstacleOf,
  plain,
  same,
  type ChangedItem,
  type FieldConflict,
  type Obstacle,
  type Snapshot,
} from "./snapshot";
import { undoneBy } from "./undo-links";

/** A conflict lists this many items and the total. */
export const MAX_CONFLICTS = 50;

export type UndoRefusal =
  | Obstacle
  /** `undoneBy` is the change that undid it. */
  | "already_undone"
  /** Another tag has the name by now. */
  | "tag_name_taken"
  /** The tag to remove again is on other tasks by now. */
  | "tag_in_use"
  /** The project to go back to was deleted for good. */
  | "project_gone"
  | "project_in_trash"
  /** The project would go into the trash, but has tasks that this leaves there. */
  | "project_not_empty"
  | "parent_gone"
  | "parent_in_trash"
  | "parent_is_subtask"
  /** An open task cannot go back under a completed one. */
  | "parent_completed"
  | "project_differs_from_parent"
  /** The task has subtasks by now, so it cannot become a subtask or go into the trash. */
  | "has_subtasks"
  /** The task has open subtasks by now, so it cannot be completed. */
  | "open_subtask"
  /** The item that the task was in the trash with is not there any more. */
  | "trash_group_changed"
  | "due_time_without_date"
  | "recurrence_without_date"
  | "recurrence_on_subtask"
  /** Another task is the next occurrence by now. */
  | "occurrence_exists";

export type Refused = { status: "refused"; reason: UndoRefusal; undoneBy?: string };

export type ItemConflict = {
  kind: AuditedEntity;
  id: string;
  title: string;
  fields: (FieldConflict & { truncated?: true })[];
};
export type Conflicted = { status: "conflict"; conflicts: ItemConflict[]; total: number };

export type UndoResult =
  /** `changeId` is the undo, null if there was nothing left to write. */
  | { status: "ok"; value: { undone: string }; changeId: string | null }
  | NotFound
  | Invalid
  | Refused
  | Conflicted;

type Failure = Refused | Conflicted;

class Refusal {
  constructor(readonly reason: UndoRefusal) {}
}
const refuse = (reason: UndoRefusal): never => {
  throw new Refusal(reason);
};


/** The time of the undo, which only the database knows. */
const NOW = "now";

/** What the undo will write to one item. */
type Planned = {
  id: string;
  action: AuditAction;
  current: Snapshot;
  values: Snapshot;
  /** A new place in the order: a former one, or null for the end. */
  place?: string | null;
};

type Plan = {
  tasks: Map<string, Planned>;
  projects: Map<string, Planned>;
  renamedTags: Map<string, Planned>;
  /** Deleted tags, as they were. */
  returningTags: Snapshot[];
  removedTags: string[];
};

// The action that says what the undo of a row does.
const inverse: Record<AuditAction, AuditAction> = {
  create: "trash",
  delete: "create",
  trash: "restore",
  restore: "trash",
  complete: "reopen",
  reopen: "complete",
  archive: "unarchive",
  unarchive: "archive",
  move: "move",
  update: "update",
};

/** The values that take back the changes of the rows. */
function planOf(rows: ChangedItem[], current: ReadonlyMap<string, Snapshot>): Plan {
  const plan: Plan = {
    tasks: new Map(),
    projects: new Map(),
    renamedTags: new Map(),
    returningTags: [],
    removedTags: [],
  };
  const maps = { task: plan.tasks, project: plan.projects, tag: plan.renamedTags };
  // What goes into the trash as a whole.
  const going = new Set(rows.filter((row) => isWholeItem(row, rows)).map((row) => row.id));
  const reopened = new Set(
    rows.filter((row) => row.action === "complete").map((row) => row.id),
  );
  // Previous occurrences that get their former next one back.
  const reclaimed = new Set(
    rows.flatMap(({ before, after }) =>
      before && after && !same(before.previousId, after.previousId) ? [before.previousId] : [],
    ),
  );

  for (const row of rows) {
    const { kind, id, before, after } = row;
    if (!after) {
      plan.returningTags.push(before!);
      continue;
    }
    const now = current.get(id)!;
    if (!before && kind === "tag") {
      plan.removedTags.push(id);
      continue;
    }
    const item: Planned = { id, action: inverse[row.action], current: now, values: {} };
    if (!before) {
      // It was created, so it goes into the trash. What goes with its parent or
      // project becomes one group with it.
      item.values.deletedAt = NOW;
      if (kind === "task") {
        const group = [now.parentId, now.projectId] as string[];
        let cause = group.find((other) => going.has(other)) ?? null;
        const previousId = now.previousId as string | null | undefined;
        if (previousId && reclaimed.has(previousId)) {
          // The link goes back to the task that had it before.
          item.values.previousId = null;
        } else if (previousId && reopened.has(previousId)) {
          // Taken back, as when the previous occurrence is reopened.
          cause ??= previousId;
        }
        item.values.trashedWith = cause;
      }
    } else {
      const changed = differences(before, after);
      for (const name of changed) {
        if (name !== "position") item.values[name] = before[name] ?? null;
      }
      const moved = changed.includes("parentId") || changed.includes("projectId");
      // A later move to another list leaves the old order without meaning.
      const sameList = same(now.parentId, after.parentId) && same(now.projectId, after.projectId);
      if (moved || (changed.includes("position") && sameList)) {
        item.place = before.position as string;
      }
    }
    maps[kind].set(id, item);
  }
  return plan;
}

/** The item as it will be. */
const after = (item: Planned): Snapshot => ({ ...item.current, ...item.values });
const changes = (item: Planned, name: string) =>
  name in item.values && !same(item.values[name], item.current[name]);
const structural = (item: Planned) =>
  ["parentId", "projectId", "status", "deletedAt", "trashedWith"].some((name) =>
    changes(item, name),
  );
const live = (task: Snapshot) => !task.deletedAt;

/**
 * Looks at the tasks and projects as they will be, and refuses what the services
 * would not allow. Subtasks follow their parent, as when it is moved.
 */
async function checkRules(read: Reader, plan: Plan) {
  const known = new Map<string, Snapshot>();
  async function load(kind: "task" | "project", ids: unknown[]) {
    const wanted = ids.filter((id): id is string => !!id && !known.has(id as string));
    for (const item of await loadItems(read, kind, [...new Set(wanted)])) {
      known.set(item.id, plain(item));
    }
  }
  const final = (id: string): Snapshot | undefined => {
    const planned = plan.tasks.get(id) ?? plan.projects.get(id);
    return planned ? after(planned) : known.get(id);
  };
  const taskOf = (id: string) => {
    const item = plan.tasks.get(id);
    if (item) return item;
    const current = known.get(id)!;
    return { id, action: "move", current, values: {} } satisfies Planned as Planned;
  };

  const ownChanges = [...plan.tasks.values()].filter(structural);
  const changedIds = ownChanges.map((item) => item.id);

  // Projects that go into the trash must leave no task behind.
  for (const project of plan.projects.values()) {
    if (!changes(project, "deletedAt") || !after(project).deletedAt) continue;
    const rows = await read
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.projectId, project.id), notTrashed(tasks)));
    const members = new Set(rows.map((row) => row.id));
    for (const task of plan.tasks.values()) {
      if (after(task).projectId === project.id) members.add(task.id);
    }
    await load("task", [...members]);
    for (const id of members) {
      const task = final(id)!;
      if (live(task) && task.projectId === project.id) refuse("project_not_empty");
    }
  }

  // The subtasks of the tasks that change.
  if (changedIds.length > 0) {
    const children = await read
      .select({ id: tasks.id })
      .from(tasks)
      .where(isAnyOf(tasks.parentId, changedIds));
    await load(
      "task",
      children.map((child) => child.id),
    );
    for (const { id } of children) {
      const child = taskOf(id);
      const parentId = after(child).parentId as string | null;
      const parent = parentId ? plan.tasks.get(parentId) : undefined;
      if (!parent) continue;
      const target = after(parent);
      const own = plan.tasks.has(id) && structural(child);
      if (changes(parent, "projectId") && !("projectId" in child.values)) {
        if (after(child).projectId !== target.projectId) {
          child.values.projectId = target.projectId;
          plan.tasks.set(id, child);
        }
      }
      if (changes(parent, "parentId") && target.parentId) {
        if (live(after(child))) refuse("has_subtasks");
        // In the trash it would be a second level. It becomes a normal task.
        child.values.parentId = null;
        child.place = null;
        plan.tasks.set(id, child);
      }
      if (own || !live(after(child))) continue;
      if (changes(parent, "deletedAt") && !live(target)) refuse("has_subtasks");
      const completes = changes(parent, "status") && target.status === "completed";
      if (completes && after(child).status === "open") refuse("open_subtask");
    }
  }

  for (const item of ownChanges) {
    const task = after(item);
    const parentId = task.parentId as string | null;
    const projectId = task.projectId as string | null;
    await load("task", [parentId, task.trashedWith]);
    await load("project", [projectId, task.trashedWith]);

    if (parentId) {
      const parent = final(parentId) ?? refuse("parent_gone");
      if (parent.parentId) refuse("parent_is_subtask");
      if (live(task)) {
        if (!live(parent)) refuse("parent_in_trash");
        if (task.status === "open" && parent.status === "completed") refuse("parent_completed");
      }
      const relisted = changes(item, "parentId") || changes(item, "projectId");
      if (relisted && parent.projectId !== projectId) refuse("project_differs_from_parent");
    }
    if (projectId) {
      const project = final(projectId) ?? refuse("project_gone");
      if (live(task) && project.deletedAt) refuse("project_in_trash");
    }
    // An occurrence that was taken back names the one it follows, which lives.
    const withdrawn = task.trashedWith === task.previousId;
    if (task.trashedWith && changes(item, "trashedWith") && !withdrawn) {
      const cause = final(task.trashedWith as string);
      if (!cause?.deletedAt) refuse("trash_group_changed");
    }
  }

  for (const item of plan.tasks.values()) {
    const task = after(item);
    const touches = (...names: string[]) => names.some((name) => changes(item, name));
    if (touches("dueDate", "dueTime") && task.dueTime && !task.dueDate) {
      refuse("due_time_without_date");
    }
    if (touches("recurrenceRule", "dueDate", "parentId") && task.recurrenceRule) {
      if (!task.dueDate) refuse("recurrence_without_date");
      if (task.parentId) refuse("recurrence_on_subtask");
    }
  }
  await checkOccurrences(read, plan);
}

/** A task has one next occurrence, so a link must be free before it goes back. */
async function checkOccurrences(read: Reader, plan: Plan) {
  const wanted = [...plan.tasks.values()].flatMap((item) =>
    changes(item, "previousId") && item.values.previousId
      ? [{ id: item.id, previousId: item.values.previousId as string }]
      : [],
  );
  if (wanted.length === 0) return;
  const holders = await read
    .select({ id: tasks.id, previousId: tasks.previousId })
    .from(tasks)
    .where(
      isAnyOf(
        tasks.previousId,
        wanted.map((link) => link.previousId),
      ),
    );
  for (const holder of holders) {
    const planned = plan.tasks.get(holder.id);
    const keeps = !planned || after(planned).previousId === holder.previousId;
    if (keeps && wanted.some((link) => link.previousId === holder.previousId)) {
      refuse("occurrence_exists");
    }
  }
}

async function checkTags(read: Reader, plan: Plan) {
  const names = [
    ...plan.returningTags.map((tag) => ({ id: tag.id as string, name: tag.name as string })),
    ...[...plan.renamedTags.values()].map((tag) => ({ id: tag.id, name: after(tag).name as string })),
  ];
  for (const { id, name } of names) {
    const other = await tagNamed(read, name, id);
    if (other && !plan.removedTags.includes(other)) refuse("tag_name_taken");
  }
  if (plan.removedTags.length === 0) return;
  // Tasks in the trash lose the tag, as when a tag is deleted.
  const links = await read
    .select({ taskId: taskTags.taskId, tagId: taskTags.tagId })
    .from(taskTags)
    .innerJoin(tasks, eq(tasks.id, taskTags.taskId))
    .where(and(isAnyOf(taskTags.tagId, plan.removedTags), notTrashed(tasks)));
  for (const { taskId, tagId } of links) {
    const planned = plan.tasks.get(taskId);
    // What this undo moves into the trash is no longer a use.
    if (planned && after(planned).deletedAt) continue;
    const kept = planned?.values.tagIds as string[] | undefined;
    if (!kept || kept.includes(tagId)) refuse("tag_in_use");
  }
}

/** The values as the database takes them. A column that is gone is left out. */
function columnValues(table: typeof tasks | typeof projects, item: Planned, now: SQL) {
  const columns = getTableColumns(table) as Record<string, { dataType: string }>;
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(item.values)) {
    const column = columns[name];
    if (!column || same(value, item.current[name])) continue;
    if (column.dataType !== "date" || value === null) result[name] = value;
    else result[name] = value === NOW ? now : new Date(value as string);
  }
  return result;
}

async function apply(change: Change, plan: Plan) {
  const { read } = change;
  for (const tag of plan.returningTags) {
    await change.insert("tag", {
      id: tag.id as string,
      name: tag.name as string,
      createdAt: new Date(tag.createdAt as string),
      // Newer than what anyone saw before it was deleted.
      version: (tag.version as number) + 1,
    });
  }

  // Tasks without a parent first: of the tasks that an action brings back, the
  // next occurrence is the first in the history, before its subtasks.
  const level = (task: Planned) => (after(task).parentId ? 1 : 0);
  const planned = [...plan.tasks.values()].sort((a, b) => level(a) - level(b));
  // First out of their parents and series, so that no step in between has two
  // levels, or two next occurrences.
  for (const task of planned) {
    for (const link of ["parentId", "previousId"] as const) {
      if (task.current[link] && changes(task, link)) {
        await change.update(task.action, "task", [task.id], { [link]: null });
        task.current = { ...task.current, [link]: null };
      }
    }
  }

  for (const project of plan.projects.values()) {
    const values = columnValues(projects, project, change.now);
    if (project.place) {
      values.position = await positionNear(read, projects, undefined, project.id, project.place);
    }
    await change.update(project.action, "project", [project.id], values);
  }

  // Tasks that get the same values are written together: a change can have
  // thousands of them, and the lock is held until the last one.
  const groups = new Map<string, { task: Planned; values: object; ids: string[] }>();
  for (const task of planned) {
    const values = columnValues(tasks, task, change.now);
    if (task.place === undefined) {
      const names = Object.keys(values).sort();
      const key = JSON.stringify([task.action, names.map((name) => [name, task.values[name]])]);
      const group = groups.get(key);
      if (group) group.ids.push(task.id);
      else groups.set(key, { task, values, ids: [task.id] });
    } else {
      const final = after(task);
      const list = taskList(final.parentId as string | null, final.projectId as string | null);
      values.position =
        task.place === null
          ? (await positionIn(read, tasks, list, { id: task.id }))!
          : await positionNear(read, tasks, list, task.id, task.place);
      await change.update(task.action, "task", [task.id], values);
    }
  }
  for (const { task, values, ids } of groups.values()) {
    await change.update(task.action, "task", ids, values);
  }

  for (const tag of plan.renamedTags.values()) {
    await change.update(tag.action, "tag", [tag.id], { name: after(tag).name as string });
  }
  for (const task of planned) {
    if (task.values.tagIds) {
      await change.setTaskTags(task.action, task.id, task.values.tagIds as string[]);
    }
  }
  for (const id of plan.removedTags) await change.deleteTag(id);
}

async function describeConflicts(
  read: Reader,
  found: { row: ChangedItem; current: Snapshot; fields: FieldConflict[] }[],
): Promise<Conflicted> {
  const listed = found.slice(0, MAX_CONFLICTS);
  const show = await shower(
    read,
    listed.flatMap(({ fields }) =>
      fields.flatMap(({ field, written, current }): [string, unknown][] => [
        [field, written],
        [field, current],
      ]),
    ),
  );
  const conflicts = listed.map(({ row, current, fields }): ItemConflict => ({
    kind: row.kind,
    id: row.id,
    title: show("title", current.title ?? current.name).value as string,
    fields: fields.map(({ field, written, current }) => {
      const from = show(field, written);
      const to = show(field, current);
      const cut = from.truncated || to.truncated;
      return {
        field,
        written: from.value,
        current: to.value,
        ...(cut ? { truncated: true as const } : {}),
      };
    }),
  }));
  return { status: "conflict", conflicts, total: found.length };
}

/**
 * Undoes a change from the history, completely or not at all. A field that the
 * change modified and that has another value by now is a conflict. Undoing a
 * creation moves the item into the trash. The undo is a change like any other,
 * so it can be undone too.
 */
export async function undoChange(
  by: Author,
  changeId: string,
  db: Database = getDb(),
): Promise<UndoResult> {
  const item = parse(itemIdSchema, changeId);
  if (item.failure) return item.failure;
  const id = item.data;

  // Actions take turns, so a second request sees the undo of the first one.
  const result = await runChange<{ undone: string }, Failure>(by, db, async (change) => {
    const { read } = change;
    const found = await read
      .select()
      .from(auditLog)
      .where(eq(auditLog.changeId, id))
      .orderBy(asc(auditLog.seq));
    if (found.length === 0) return notFound;
    const earlier = (await undoneBy(read, [id])).get(id);
    if (earlier) return { status: "refused", reason: "already_undone", undoneBy: earlier };

    const rows = found.map(
      (row): ChangedItem => ({
        kind: row.entityType,
        id: row.entityId,
        action: row.action,
        before: row.before,
        after: row.after,
      }),
    );
    const { current, tagIds } = await statesOf(read, rows);
    const obstacle = obstacleOf(rows, current, tagIds);
    if (obstacle) return { status: "refused", reason: obstacle };

    const conflicting = rows.flatMap((row) => {
      const now = current.get(row.id);
      const fields = conflictsOf(row, now, { whole: isWholeItem(row, rows), tagIds });
      return fields.length > 0 ? [{ row, current: now!, fields }] : [];
    });
    if (conflicting.length > 0) return describeConflicts(read, conflicting);

    const plan = planOf(rows, current);
    try {
      await checkTags(read, plan);
      await checkRules(read, plan);
    } catch (error) {
      if (error instanceof Refusal) return { status: "refused", reason: error.reason };
      throw error;
    }
    await apply(change, plan);
    change.undoes(id);
    return ok({ undone: id });
  });
  return result as UndoResult;
}

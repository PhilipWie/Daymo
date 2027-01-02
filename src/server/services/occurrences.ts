// The next occurrence of a repeating task. Everything here runs inside the action
// of the caller and writes only through its `Change`, so that it is part of the
// same transaction and the same entry in the history.
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { today } from "../../lib/due-date";
import { addDays, daysBetween, lastDate } from "../../lib/recurrence/dates";
import { nextDueDate } from "../../lib/recurrence/expand";
import { parseRule } from "../../lib/recurrence/rule";
import { auditLog, tags, tasks, timeBlocks } from "../db/schema";

import type { Author } from "./actor";
import type { Change } from "./change";
import { positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf, loadItem, notTrashed, selectTasks, type Reader, type Task } from "./records";
import { undoneBy } from "./undo-links";
import { readTimeZone } from "./user-settings";

export type NextOccurrence = {
  id: string;
  /**
   * `created` and `restored`: there is a new open next occurrence. `trashed`:
   * reopening moved it to the trash. `kept`: it exists and was left as it is.
   */
  outcome: "created" | "restored" | "trashed" | "kept";
  dueDate: string | null;
};

async function nextOf(read: Reader, id: string): Promise<Task | undefined> {
  const [next] = await selectTasks(read, eq(tasks.previousId, id));
  return next;
}

const subtasksOf = (read: Reader, id: string, where: SQL) =>
  selectTasks(read, and(eq(tasks.parentId, id), where), asc(tasks.position), asc(tasks.id));

// A row of an old change, or of an item that was deleted for good.
const blank = and(isNull(auditLog.before), isNull(auditLog.after))!;

/**
 * The changes in which the task was completed as a repeating task of its own. A
 * completion as a subtask wrote the next occurrence of its parent, not its own.
 * A blank row does not say which it was. The task that was acted on comes first
 * in its change, before its subtasks.
 */
const completionsOf = (read: Reader, id: string) => {
  const earlier = alias(auditLog, "earlier");
  return read
    .select({ changeId: auditLog.changeId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, id),
        eq(auditLog.action, "complete"),
        or(
          and(
            sql`${auditLog.before}->>'parentId' is null`,
            sql`${auditLog.before}->>'recurrenceRule' is not null`,
          ),
          and(
            blank,
            notExists(
              read
                .select({ id: earlier.id })
                .from(earlier)
                .where(
                  and(
                    eq(earlier.changeId, auditLog.changeId),
                    eq(earlier.entityType, "task"),
                    eq(earlier.action, "complete"),
                    lt(earlier.seq, auditLog.seq),
                  ),
                ),
            ),
          ),
        ),
      ),
    );
};

/**
 * The next occurrence that a completion of `previousId` wrote last, also if it
 * was deleted for good since. Of the tasks that such a change creates or brings
 * back, it is written first, before the copies of the subtasks.
 */
async function formerNext(read: Reader, previousId: string): Promise<string | undefined> {
  const written = and(
    eq(auditLog.entityType, "task"),
    inArray(auditLog.action, ["create", "restore"]),
    inArray(auditLog.changeId, completionsOf(read, previousId)),
  );
  const [last] = await read
    .select({ changeId: auditLog.changeId })
    .from(auditLog)
    .where(written)
    .orderBy(desc(auditLog.seq))
    .limit(1);
  if (!last) return undefined;
  const [first] = await read
    .select({ id: auditLog.entityId })
    .from(auditLog)
    .where(and(written, eq(auditLog.changeId, last.changeId)))
    .orderBy(asc(auditLog.seq))
    .limit(1);
  return first!.id;
}

/**
 * Whether the next occurrence went to the trash because the previous one was
 * reopened, by the action itself or by undoing the completion: both write that
 * in one change, and mark it with the previous one. Otherwise the user deleted
 * it. The history keeps the change also after deleting for good.
 */
async function takenBack(read: Reader, previousId: string, nextId: string): Promise<boolean> {
  const [trashed] = await read
    .select({
      changeId: auditLog.changeId,
      // Null in a row without content.
      cause: sql<string | null>`${auditLog.after}->>'trashedWith'`,
      blank: sql<boolean>`${blank}`,
    })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, nextId),
        eq(auditLog.action, "trash"),
      ),
    )
    .orderBy(desc(auditLog.seq))
    .limit(1);
  if (!trashed) return false;
  // Also how undoing a restore puts a taken back one into the trash again.
  if (trashed.cause === previousId) return true;
  // An old row says nothing, but the task in the trash still does.
  if (trashed.blank && (await loadItem(read, "task", nextId))?.trashedWith === previousId) {
    return true;
  }
  const [reopened] = await read
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.changeId, trashed.changeId),
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, previousId),
        eq(auditLog.action, "reopen"),
      ),
    )
    .limit(1);
  return !!reopened;
}

/**
 * The last time the user changed the rule or started the series again. A change
 * that is undone does not count, and an undo of it does not either: together
 * they leave the series as it was. A redo brings the change back, so from then
 * on it counts again. A blank row no longer says what the change was, so it counts
 * too: a next occurrence too many can be seen and deleted, but nobody would
 * notice that a series has ended.
 */
async function lastNewSeries(read: Reader, id: string): Promise<number | undefined> {
  const differs = (key: string) =>
    sql`${auditLog.before}->>${key} is distinct from ${auditLog.after}->>${key}`;
  const ofTask = and(eq(auditLog.entityType, "task"), eq(auditLog.entityId, id));
  const found = await read
    .select({ seq: auditLog.seq, changeId: auditLog.changeId })
    .from(auditLog)
    .where(
      and(
        ofTask,
        eq(auditLog.action, "update"),
        isNull(auditLog.undoOf),
        or(blank, differs("recurrenceRule"), differs("recurrenceStart")),
      ),
    );
  if (found.length === 0) return undefined;
  const undone = await undoneBy(
    read,
    found.map((row) => row.changeId),
  );
  const standing = found.filter((row) => !undone.has(row.changeId));
  if (standing.length === 0) return undefined;

  // The redos: every second step down the chain of undos.
  const seqs = standing.map((row) => row.seq!);
  let targets = standing.map((row) => row.changeId);
  for (let redo = false; targets.length > 0; redo = !redo) {
    const next = await read
      .select({ seq: auditLog.seq, changeId: auditLog.changeId })
      .from(auditLog)
      .where(and(ofTask, isAnyOf(auditLog.undoOf, targets)));
    if (redo) seqs.push(...next.map((row) => row.seq!));
    targets = next.map((row) => row.changeId);
  }
  return Math.max(...seqs);
}

/**
 * Whether the user deleted the next occurrence, and it counts: a new series that
 * began afterwards has nothing to do with it.
 */
async function deletedByUser(read: Reader, previousId: string, nextId: string): Promise<boolean> {
  if (await takenBack(read, previousId, nextId)) return false;
  const since = await lastNewSeries(read, previousId);
  if (since === undefined) return true;
  const [trashed] = await read
    .select({ seq: auditLog.seq })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, nextId),
        eq(auditLog.action, "trash"),
      ),
    )
    .orderBy(desc(auditLog.seq))
    .limit(1);
  return !trashed || trashed.seq > since;
}

/** For a repeated request: what is there, without writing anything. */
export function knownNext(read: Reader, previousId: string): Promise<NextOccurrence | null> {
  return withoutQueryDetails(async () => {
    const next = await nextOf(read, previousId);
    if (!next) return null;
    const { id, dueDate } = next;
    if (!next.deletedAt) return { id, outcome: "kept", dueDate };
    const back = await takenBack(read, previousId, id);
    return back ? { id, outcome: "trashed", dueDate } : null;
  });
}

/** Why a completion creates no next occurrence, where the user should know. */
export type NoNext = "ended" | "unsupported";

/** For a repeated completion: the same answer as the first one, without writing. */
export function knownNoNext(by: Author, read: Reader, task: Task): Promise<NoNext | null> {
  return withoutQueryDetails(async () => {
    const { recurrenceRule: rule, recurrenceStart: start, dueDate } = task;
    if (!rule || !start || !dueDate) return null;
    if ((await nextOf(read, task.id)) || (await formerNext(read, task.id))) return null;
    if (!("rule" in parseRule(rule))) return "unsupported";
    const day = today(new Date(), await readTimeZone(by, read));
    return nextDueDate({ rule, start, dueDate, today: day }) ? null : "ended";
  });
}

/**
 * Why completing this saved task, with this rule and start, would create nothing:
 * the next occurrence is there already, or the user deleted it.
 */
export function blockedNext(
  read: Reader,
  task: Task,
  series: { rule: string; start: string },
): Promise<"exists" | "deleted" | null> {
  return withoutQueryDetails(async () => {
    const next = await nextOf(read, task.id);
    if (next && !next.deletedAt) return "exists";
    const formerId = next?.id ?? (await formerNext(read, task.id));
    // Saving another rule or start first begins a new series.
    const begins =
      series.rule !== task.recurrenceRule || series.start !== task.recurrenceStart;
    if (!formerId || begins) return null;
    return (await deletedByUser(read, task.id, formerId)) ? "deleted" : null;
  });
}

/**
 * Creates the occurrence that follows the completed `task`, or brings back the
 * one that reopening it had moved to the trash, with the values of `task` as they
 * are now. There is never a second one, and one that the user deleted stays
 * deleted. If the one that reopening took back was deleted for good, a new one
 * is created.
 */
export async function repeatTask(
  by: Author,
  change: Change,
  task: Task,
): Promise<NextOccurrence | NoNext | null> {
  const next = await nextOf(change.read, task.id);
  if (next && !next.deletedAt) return { id: next.id, outcome: "kept", dueDate: next.dueDate };
  const formerId = next?.id ?? (await formerNext(change.read, task.id));
  let revived = next;
  if (formerId && !(await takenBack(change.read, task.id, formerId))) {
    if (await deletedByUser(change.read, task.id, formerId)) return null;
    // Deleted before the new series: it stays in the trash, as a task of its own.
    if (next) await change.update("update", "task", [next.id], { previousId: null });
    revived = undefined;
  }

  const { recurrenceRule: rule, recurrenceStart: start, dueDate } = task;
  if (!rule || !start || !dueDate) return null;
  // Only from outside the services. Completing works, but nothing follows.
  if (!("rule" in parseRule(rule))) return "unsupported";
  const due = nextDueDate({
    rule,
    start,
    dueDate,
    today: today(new Date(), await readTimeZone(by, change.read)),
  });
  if (!due) return "ended";

  const values = {
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    dueDate: due,
    dueTime: task.dueTime,
    estimateMinutes: task.estimateMinutes,
    projectId: task.projectId,
    recurrenceRule: rule,
    recurrenceStart: start,
    position: task.position,
  };
  let id: string;
  const action = revived ? "restore" : "create";
  if (revived) {
    id = revived.id;
    await change.update(action, "task", [id], {
      ...values,
      status: "open",
      completedAt: null,
      deletedAt: null,
      trashedWith: null,
    });
  } else {
    id = await change.insert("task", { ...values, previousId: task.id });
  }
  await change.setTaskTags(action, id, task.tagIds);
  await copySubtasks(change, task, id, daysBetween(dueDate, due));
  return { id, outcome: revived ? "restored" : "created", dueDate: due };
}

/** Open copies of the subtasks. The copies from last time are used again. */
async function copySubtasks(change: Change, from: Task, toId: string, days: number) {
  const sources = await subtasksOf(change.read, from.id, notTrashed(tasks));
  const copies = await subtasksOf(change.read, toId, eq(tasks.trashedWith, toId));
  for (const [index, source] of sources.entries()) {
    const values = {
      title: source.title,
      notes: source.notes,
      priority: source.priority,
      dueDate: source.dueDate && (addDays(source.dueDate, days) ?? lastDate),
      dueTime: source.dueTime,
      estimateMinutes: source.estimateMinutes,
      projectId: from.projectId,
      position: source.position,
    };
    const copy = copies[index];
    let id: string;
    if (copy) {
      id = copy.id;
      await change.update("restore", "task", [id], {
        ...values,
        status: "open",
        completedAt: null,
        deletedAt: null,
        trashedWith: null,
      });
    } else {
      id = await change.insert("task", { ...values, parentId: toId });
    }
    await change.setTaskTags(copy ? "restore" : "create", id, source.tagIds);
  }
  // Left over, so it must not come back when the occurrence is restored later.
  const left = copies.slice(sources.length).map((copy) => copy.id);
  await change.update("update", "task", left, { trashedWith: null });
}

// What makes an occurrence changed. Not the position: sorting is not editing.
const content = [
  "title",
  "notes",
  "status",
  "priority",
  "dueDate",
  "dueTime",
  "estimateMinutes",
  "projectId",
  "parentId",
  "recurrenceRule",
  "recurrenceStart",
] as const;

/**
 * Whether the open next occurrence and its subtasks are as the completion of
 * `previousId` wrote them, according to the history. Without that history they
 * count as changed.
 */
async function isUnchanged(read: Reader, previousId: string, next: Task): Promise<boolean> {
  // It already has a successor of its own, outside the trash.
  const successor = await nextOf(read, next.id);
  if (successor && !successor.deletedAt) return false;

  // The last completion that wrote the next occurrence.
  const [written] = await read
    .select({ changeId: auditLog.changeId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, next.id),
        inArray(auditLog.changeId, completionsOf(read, previousId)),
      ),
    )
    .orderBy(desc(auditLog.seq))
    .limit(1);
  if (!written) return false;

  const rows = await read
    .select({ action: auditLog.action, before: auditLog.before, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.changeId, written.changeId), eq(auditLog.entityType, "task")));
  // Deleting for good blanks rows. A copy that the completion wrote is then gone,
  // which is a change. Other blank rows are of subtasks of the previous one.
  const lost = rows.some(
    (row) => !row.before && !row.after && (row.action === "create" || row.action === "restore"),
  );
  if (lost) return false;
  const then = new Map(
    rows
      .flatMap((row) => (row.after ? [row.after as unknown as Task] : []))
      .filter((task) => !task.deletedAt && (task.id === next.id || task.parentId === next.id))
      .map((task) => [task.id, task]),
  );
  const now = [next, ...(await subtasksOf(read, next.id, notTrashed(tasks)))];
  if (now.length !== then.size) return false;
  // Time that is planned for it would disappear with it.
  const [planned] = await read
    .select({ id: timeBlocks.id })
    .from(timeBlocks)
    .where(
      isAnyOf(
        timeBlocks.taskId,
        now.map((task) => task.id),
      ),
    )
    .limit(1);
  if (planned) return false;

  // Deleting a tag removes it from all tasks, which is not an edit of this one.
  const tagIds = [...then.values()].flatMap((task) => task.tagIds);
  const existing = new Set(
    (await read.select({ id: tags.id }).from(tags).where(isAnyOf(tags.id, tagIds))).map(
      (tag) => tag.id,
    ),
  );
  return now.every((task) => {
    const before = then.get(task.id);
    return (
      before !== undefined &&
      content.every((key) => task[key] === before[key]) &&
      task.tagIds.join() === before.tagIds.filter((id) => existing.has(id)).join()
    );
  });
}

/**
 * For a task that was reopened: moves its next occurrence with its subtasks to
 * the trash if it is unchanged and open. Returns null if there is none.
 */
export async function withdrawNext(change: Change, task: Task): Promise<NextOccurrence | null> {
  const next = await nextOf(change.read, task.id);
  if (!next || next.deletedAt) return null;
  const { id, dueDate } = next;
  if (!(await isUnchanged(change.read, task.id, next))) return { id, outcome: "kept", dueDate };

  const subtasks = await subtasksOf(change.read, next.id, notTrashed(tasks));
  await change.update("trash", "task", [next.id], {
    deletedAt: change.now,
    trashedWith: task.id,
  });
  await change.update(
    "trash",
    "task",
    subtasks.map((subtask) => subtask.id),
    { deletedAt: change.now, trashedWith: next.id },
  );
  return { id, outcome: "trashed", dueDate };
}

/**
 * A next occurrence shares its position with the previous one, so there is no
 * room between them. Before something is placed after `anchorId`, this moves the
 * items that share its position behind it a little further back.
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

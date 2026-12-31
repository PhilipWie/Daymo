// The trash: what the user put into it, and deleting it for good. Restoring is
// done by `restoreTask` and `restoreProject`.
import { and, asc, isNotNull, or, sql } from "drizzle-orm";

import { deleteForGoodSchema, itemIdSchema, listTrashSchema } from "../../lib/task-input";
import { getDb, type Database } from "../db/client";
import { projects, tasks } from "../db/schema";

import { runChange, type Author, type Change } from "./change";
import { positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf, loadItem, taskList, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  type Forbidden,
  type Outcome,
  type ReadResult,
  type WriteResult,
} from "./results";
import { alongIndex, isEntry, isWithdrawn, markOf, takenAlong } from "./trash-content";

export type TrashEntry = {
  kind: "task" | "project";
  id: string;
  title: string;
  deletedAt: Date;
  version: number;
  /** The tasks that went into the trash with it: restored and deleted with it. */
  tasks: number;
  /**
   * Further tasks that are deleted with it, but not restored: occurrences that
   * reopening took back, and their subtasks. After restoring, they are entries.
   */
  alsoDeleted: number;
  /** An occurrence that reopening the previous one took back. */
  withdrawn: boolean;
  /** Pass it to delete this entry for good. */
  mark: string;
  /** Where it belonged. Always null for a project. */
  projectId: string | null;
  projectName: string | null;
  /** Of that project, or of the project that the entry is. Null in the Inbox. */
  projectColor: string | null;
  parentId: string | null;
  parentTitle: string | null;
};

/** An entry as far as telling whether what it covers has changed. */
export type TrashRoot = Pick<TrashEntry, "id" | "kind" | "tasks" | "alsoDeleted" | "mark">;

export type Trash = {
  /** The newest first. */
  entries: TrashEntry[];
  /** There are more entries than the limit. */
  hasMore: boolean;
  /** Everything that emptying the trash would delete. */
  total: { projects: number; tasks: number };
  /** Pass it to empty the trash. */
  mark: string;
  /** Every entry, also those beyond the limit. */
  all: TrashRoot[];
};

/** What was deleted for good, or what would be if the caller confirms again. */
export type Deleted = { projects: number; tasks: number; mark: string };

export type DeleteForGoodResult = WriteResult<Deleted> | Forbidden;

async function readTrash(read: Reader) {
  const trashedProjects = await read
    .select({
      id: projects.id,
      title: projects.name,
      color: projects.color,
      version: projects.version,
      deletedAt: projects.deletedAt,
    })
    .from(projects)
    .where(isNotNull(projects.deletedAt));
  const trashedTasks = await read
    .select({
      id: tasks.id,
      title: tasks.title,
      version: tasks.version,
      deletedAt: tasks.deletedAt,
      projectId: tasks.projectId,
      parentId: tasks.parentId,
      trashedWith: tasks.trashedWith,
      previousId: tasks.previousId,
    })
    .from(tasks)
    .where(isNotNull(tasks.deletedAt));
  return { projects: trashedProjects, tasks: trashedTasks };
}

type Contents = Awaited<ReturnType<typeof readTrash>>;

/** The tasks that are entries of their own. */
function taskEntries(trash: Contents) {
  const trashed = new Set(trash.tasks.map((task) => task.id));
  return trash.tasks.filter((task) => isEntry(task, trashed));
}

/**
 * All entries and what went with them. A task that something else than the user
 * put there, along with an item that is not in the trash, is not part of it.
 */
function everything(trash: Contents) {
  const own = taskEntries(trash);
  const roots = [...trash.projects, ...own].map((item) => item.id);
  const all = [...own, ...takenAlong(trash.tasks, roots)];
  return {
    projects: trash.projects,
    tasks: all,
    mark: markOf([...trash.projects, ...all]),
  };
}

export async function listTrash(
  _by: Author,
  input: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<Trash>> {
  const { data, failure } = parse(listTrashSchema, input);
  if (failure) return failure;

  return withoutQueryDetails(() =>
    // One snapshot, so that the marks and the list are of the same moment.
    db.transaction(
      async (tx) => {
        const trash = await readTrash(tx);
        const all = everything(trash);
        const roots = [
          ...trash.projects.map((item) => ({ kind: "project" as const, item })),
          ...taskEntries(trash).map((item) => ({ kind: "task" as const, item })),
        ].sort(
          (a, b) =>
            b.item.deletedAt!.getTime() - a.item.deletedAt!.getTime() ||
            b.item.id.localeCompare(a.item.id),
        );
        const page = roots.slice(0, data.limit);

        const places = page.flatMap((root) => (root.kind === "task" ? [root.item] : []));
        const parentIds = places.flatMap((task) => task.parentId ?? []);
        const projectIds = places.flatMap((task) => task.projectId ?? []);
        const parents = parentIds.length
          ? await tx
              .select({ id: tasks.id, title: tasks.title })
              .from(tasks)
              .where(isAnyOf(tasks.id, parentIds))
          : [];
        const homes = projectIds.length
          ? await tx
              .select({ id: projects.id, name: projects.name, color: projects.color })
              .from(projects)
              .where(isAnyOf(projects.id, projectIds))
          : [];
        const parentTitle = new Map(parents.map((row) => [row.id, row.title]));
        const home = new Map(homes.map((row) => [row.id, row]));

        const takenWith = alongIndex(trash.tasks);
        const covered = roots.map(({ kind, item }): TrashRoot => {
          const along = takenWith([item.id]);
          const restored = along.filter(
            (other) => other.trashedWith === item.id && !isWithdrawn(other),
          ).length;
          return {
            kind,
            id: item.id,
            tasks: restored,
            alsoDeleted: along.length - restored,
            mark: markOf([item, ...along]),
          };
        });
        const entries = page.map(({ kind, item }, index): TrashEntry => {
          const task = kind === "task" ? (item as Contents["tasks"][number]) : null;
          return {
            ...covered[index]!,
            kind,
            title: item.title,
            deletedAt: item.deletedAt!,
            version: item.version,
            withdrawn: !!task && isWithdrawn(task),
            projectId: task?.projectId ?? null,
            projectName: home.get(task?.projectId ?? "")?.name ?? null,
            projectColor: task
              ? (home.get(task.projectId ?? "")?.color ?? null)
              : (item as Contents["projects"][number]).color,
            parentId: task?.parentId ?? null,
            parentTitle: parentTitle.get(task?.parentId ?? "") ?? null,
          };
        });
        return ok({
          entries,
          hasMore: roots.length > page.length,
          total: { projects: all.projects.length, tasks: all.tasks.length },
          mark: all.mark,
          all: covered,
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

/**
 * Deletes the items for good. What else refers to one of them stays, without the
 * reference: a task that was put into the trash on its own earlier becomes a
 * normal task, or one of the Inbox, and a later occurrence follows none.
 */
async function deleteAll(change: Change, projectIds: string[], taskIds: string[]) {
  const { read } = change;
  const goingProjects = new Set(projectIds);
  const goingTasks = new Set(taskIds);
  const staying = await read
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        or(isAnyOf(tasks.parentId, taskIds), isAnyOf(tasks.projectId, projectIds)),
        sql`not (${isAnyOf(tasks.id, taskIds)})`,
      ),
    )
    .orderBy(asc(tasks.position), asc(tasks.id));
  for (const { id } of staying) {
    const task = (await loadItem(read, "task", id))!;
    const parentId = task.parentId && goingTasks.has(task.parentId) ? null : task.parentId;
    const projectId = task.projectId && goingProjects.has(task.projectId) ? null : task.projectId;
    const position = (await positionIn(read, tasks, taskList(parentId, projectId), { id }))!;
    await change.update("move", "task", [id], { parentId, projectId, position });
  }
  // Here and not by the foreign key, so that the history has it.
  const followers = await read
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(isAnyOf(tasks.previousId, taskIds), sql`not (${isAnyOf(tasks.id, taskIds)})`));
  await change.update(
    "update",
    "task",
    followers.map((task) => task.id),
    { previousId: null },
  );
  await change.purge({ taskIds, projectIds });
}

// Only the user in the web UI may do this, whatever an adapter allows.
const mayDelete = (by: Author) => (typeof by === "string" ? by : by.actor) === "ui";
const forbidden: Forbidden = { status: "forbidden" };

async function deleteNow(
  by: Author,
  db: Database,
  seen: string,
  choose: (change: Change, trash: Contents) => Promise<Outcome<ReturnType<typeof everything>>>,
): Promise<WriteResult<Deleted>> {
  return runChange<Deleted>(by, db, async (change) => {
    const chosen = await choose(change, await readTrash(change.read));
    if (chosen.status !== "ok") return chosen as Outcome<Deleted>;
    const { projects: goingProjects, tasks: goingTasks, mark } = chosen.value;
    const deleted = { projects: goingProjects.length, tasks: goingTasks.length, mark };
    if (mark !== seen) return { status: "conflict", current: deleted };
    await deleteAll(
      change,
      goingProjects.map((item) => item.id),
      goingTasks.map((item) => item.id),
    );
    return ok(deleted);
  });
}

async function deleteEntry(
  entity: "task" | "project",
  by: Author,
  id: string,
  input: unknown,
  db: Database,
): Promise<DeleteForGoodResult> {
  if (!mayDelete(by)) return forbidden;
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(deleteForGoodSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;

  return deleteNow(by, db, data.mark, async (change, trash) => {
    const found = await loadItem(change.read, entity, item.data);
    if (!found) return notFound;
    if (!found.deletedAt) return invalid("not_in_trash");
    const own = entity === "task" ? taskEntries(trash).filter((task) => task.id === found.id) : [];
    if (entity === "task" && own.length === 0) return invalid("part_of_another_entry");
    const along = takenAlong(trash.tasks, [found.id]);
    const chosen = {
      projects: trash.projects.filter((project) => project.id === found.id),
      tasks: [...own, ...along],
    };
    return ok({ ...chosen, mark: markOf([...chosen.projects, ...chosen.tasks]) });
  });
}

/** Deletes a task in the trash for good, with what went there with it. */
export async function deleteTaskForGood(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<DeleteForGoodResult> {
  return deleteEntry("task", by, id, input, db);
}

/** Deletes a project in the trash for good, with the tasks that went there with it. */
export async function deleteProjectForGood(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<DeleteForGoodResult> {
  return deleteEntry("project", by, id, input, db);
}

/** Deletes everything in the trash for good, if it is still what the user saw. */
export async function emptyTrash(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<DeleteForGoodResult> {
  if (!mayDelete(by)) return forbidden;
  const { data, failure } = parse(deleteForGoodSchema, input);
  if (failure) return failure;

  return deleteNow(by, db, data.mark, async (_, trash) => ok(everything(trash)));
}

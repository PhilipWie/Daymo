// The trash: what the user put into it, and deleting it for good. Restoring is
// done by `restoreTask`, `restoreProject` and `restoreEvent`.
import type { EventWhen } from "../../lib/event-time";
import { deleteForGoodSchema, listTrashSchema } from "../../lib/task-input";
import { getDb, type Database } from "../db/client";
import { projects, tasks } from "../db/schema";

import type { Author } from "./actor";
import { runChange, type Change } from "./change";
import { kindNames, kindOf, type ItemKind, type TrashKind } from "./kinds";
import type { TrashedItem } from "./kinds/kind";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf, loadItem, type Reader } from "./records";
import {
  invalid,
  notFound,
  ok,
  parse,
  parseTarget,
  type Forbidden,
  type Outcome,
  type ReadResult,
  type WriteResult,
} from "./results";
import { alongIndex, isEntry, isWithdrawn, markOf, takenAlong } from "./trash-content";

export type TrashEntry = {
  kind: TrashKind;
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
  /** Where it belonged. Always null for a project and an event. */
  projectId: string | null;
  projectName: string | null;
  /** Of that project, or of the project that the entry is. Null in the Inbox. */
  projectColor: string | null;
  parentId: string | null;
  parentTitle: string | null;
  /** When an event is. Null for others. */
  when: EventWhen | null;
  /** A repeating event, which goes into the trash as a whole. */
  repeats: boolean;
};

/** An entry as far as telling whether what it covers has changed. */
export type TrashRoot = Pick<TrashEntry, "id" | "kind" | "tasks" | "alsoDeleted" | "mark">;

export type Trash = {
  /** The newest first. */
  entries: TrashEntry[];
  /** There are more entries than the limit. */
  hasMore: boolean;
  /** Everything that emptying the trash would delete. */
  total: { projects: number; tasks: number; events: number };
  /** Pass it to empty the trash. */
  mark: string;
  /** Every entry, also those beyond the limit. */
  all: TrashRoot[];
};

/** What was deleted for good, or what would be if the caller confirms again. */
export type Deleted = { projects: number; tasks: number; events: number; mark: string };

/** Of an item that existed: whether it is gone, and not only in the trash. */
export function isDeletedForGood(
  _by: Author,
  kind: ItemKind,
  id: string,
  db: Database = getDb(),
): Promise<ReadResult<boolean>> {
  return withoutQueryDetails(async () => ok(!(await loadItem(db, kind, id))));
}

export type DeleteForGoodResult = WriteResult<Deleted> | Forbidden;

type Item = TrashedItem & { kind: TrashKind };

/** Every item in the trash. */
async function readTrash(read: Reader): Promise<Item[]> {
  const found: Item[] = [];
  for (const kind of kindNames()) {
    const { trash } = kindOf(kind);
    if (!trash) continue;
    // `kindOf` loses which kinds have a trash. This one does.
    const trashed = kind as TrashKind;
    const items = await trash.read(read);
    found.push(...items.map((item) => ({ ...item, kind: trashed })));
  }
  return found;
}

/** The items that are entries of their own. */
function entriesOf(trash: Item[]) {
  const trashed = new Set(trash.map((item) => item.id));
  return trash.filter((item) => isEntry(item, trashed));
}

/**
 * All entries and what went with them. A task that something else than the user
 * put there, along with an item that is not in the trash, is not part of it.
 */
function everything(trash: Item[]) {
  const own = entriesOf(trash);
  const items = [
    ...own,
    ...takenAlong(
      trash,
      own.map((item) => item.id),
    ),
  ];
  return { items, mark: markOf(items) };
}

const idsOf = (items: Item[], kind: ItemKind) =>
  items.filter((item) => item.kind === kind).map((item) => item.id);

/** The name of each count in the results. A new kind with a trash needs one. */
const countNames = {
  task: "tasks",
  project: "projects",
  event: "events",
} as const satisfies Record<TrashKind, string>;

function countsOf(items: Item[]) {
  const counts = { projects: 0, tasks: 0, events: 0 };
  for (const item of items) counts[countNames[item.kind]]++;
  return counts;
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
        const roots = entriesOf(trash).sort(
          (a, b) =>
            b.deletedAt!.getTime() - a.deletedAt!.getTime() || b.id.localeCompare(a.id),
        );
        const page = roots.slice(0, data.limit);

        const parentIds = page.flatMap((item) => item.parentId ?? []);
        const projectIds = page.flatMap((item) => item.projectId ?? []);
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

        const takenWith = alongIndex(trash);
        const covered = roots.map((item): TrashRoot => {
          const along = takenWith([item.id]);
          const restored = along.filter(
            (other) => other.trashedWith === item.id && !isWithdrawn(other),
          ).length;
          return {
            kind: item.kind,
            id: item.id,
            tasks: restored,
            alsoDeleted: along.length - restored,
            mark: markOf([item, ...along]),
          };
        });
        const entries = page.map((item, index): TrashEntry => {
          const inProject = home.get(item.projectId ?? "");
          return {
            ...covered[index]!,
            title: item.title,
            deletedAt: item.deletedAt!,
            version: item.version,
            withdrawn: isWithdrawn(item),
            projectId: item.projectId ?? null,
            projectName: inProject?.name ?? null,
            // A project has its own color.
            projectColor: item.color ?? inProject?.color ?? null,
            parentId: item.parentId ?? null,
            parentTitle: parentTitle.get(item.parentId ?? "") ?? null,
            when: item.when ?? null,
            repeats: !!item.repeats,
          };
        });
        return ok({
          entries,
          hasMore: roots.length > page.length,
          total: countsOf(all.items),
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
 * reference.
 */
async function deleteAll(change: Change, items: Item[]) {
  const going = Object.fromEntries(
    kindNames().map((kind) => [kind, idsOf(items, kind)]),
  ) as Record<ItemKind, string[]>;
  for (const kind of kindNames()) await kindOf(kind).trash?.detach?.(change, going);
  await change.purge(going);
}

// Only the user in the web UI may do this, whatever an adapter allows.
const mayDelete = (by: Author) => by.actor === "ui";
const forbidden: Forbidden = { status: "forbidden" };

async function deleteNow(
  by: Author,
  db: Database,
  seen: string,
  choose: (change: Change, trash: Item[]) => Promise<Outcome<ReturnType<typeof everything>>>,
): Promise<WriteResult<Deleted>> {
  return runChange<Deleted>(by, db, async (change) => {
    const chosen = await choose(change, await readTrash(change.read));
    if (chosen.status !== "ok") return chosen as Outcome<Deleted>;
    const { items, mark } = chosen.value;
    const deleted = { ...countsOf(items), mark };
    if (mark !== seen) return { status: "conflict", current: deleted };
    await deleteAll(change, items);
    return ok(deleted);
  });
}

async function deleteEntry(
  entity: TrashKind,
  by: Author,
  id: string,
  input: unknown,
  db: Database,
): Promise<DeleteForGoodResult> {
  if (!mayDelete(by)) return forbidden;
  const { itemId, data, failure } = parseTarget(deleteForGoodSchema, id, input);
  if (failure) return failure;

  return deleteNow(by, db, data.mark, async (change, trash) => {
    const found = await loadItem(change.read, entity, itemId);
    if (!found) return notFound;
    if (!("deletedAt" in found) || !found.deletedAt) return invalid("not_in_trash");
    // Clients choose IDs, so items of two kinds can have the same one.
    const own = entriesOf(trash).filter(
      (entry) => entry.kind === entity && entry.id === found.id,
    );
    if (own.length === 0) return invalid("part_of_another_entry");
    const items = [...own, ...takenAlong(trash, [found.id])];
    return ok({ items, mark: markOf(items) });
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

/** Deletes an event in the trash for good. */
export async function deleteEventForGood(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<DeleteForGoodResult> {
  return deleteEntry("event", by, id, input, db);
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

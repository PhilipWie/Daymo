import { and, asc, eq, isNull } from "drizzle-orm";

import {
  createProjectSchema,
  itemIdSchema,
  listProjectsSchema,
  moveProjectSchema,
  updateProjectSchema,
  versionSchema,
} from "../../lib/task-input";
import { getDb, type Database } from "../db/client";
import { projects, tasks } from "../db/schema";

import { changeItem, runChange, type Author, type Change } from "./change";
import { isPlacedAfter, positionIn } from "./position";
import { withoutQueryDetails } from "./query-error";
import { loadItem, notTrashed, type Project } from "./records";
import { invalid, ok, parse, type ReadResult, type WriteResult } from "./results";

export async function createProject(
  by: Author,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Project>> {
  const { data, failure } = parse(createProjectSchema, input);
  if (failure) return failure;

  return runChange(by, db, async (change) => {
    const position = (await positionIn(change.read, projects, undefined, {}))!;
    const id = await change.insert("project", { ...data, position });
    return ok((await loadItem(change.read, "project", id))!);
  });
}

export async function updateProject(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Project>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(updateProjectSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { expectedVersion, ...values } = data;
  const target = { entity: "project" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, project) => {
    await change.update("update", "project", [project.id], values);
  });
}

// Actions without other input than the expected version.
async function projectAction(
  by: Author,
  id: string,
  input: unknown,
  db: Database,
  run: (change: Change, project: Project) => Promise<void>,
  /** For the trash: also finds trashed projects. */
  trash?: { done: (project: Project) => boolean },
): Promise<WriteResult<Project>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(versionSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const target = { entity: "project" as const, id: item.data, ...data };
  return changeItem(by, db, { ...target, withTrashed: !!trash, done: trash?.done }, run);
}

export function archiveProject(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return projectAction(by, id, input, db, async (change, project) => {
    if (project.archivedAt) return;
    await change.update("archive", "project", [project.id], { archivedAt: change.now });
  });
}

export function unarchiveProject(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return projectAction(by, id, input, db, async (change, project) => {
    await change.update("unarchive", "project", [project.id], { archivedAt: null });
  });
}

export async function moveProject(
  by: Author,
  id: string,
  input: unknown,
  db: Database = getDb(),
): Promise<WriteResult<Project>> {
  const item = parse(itemIdSchema, id);
  const { data, failure } = parse(moveProjectSchema, input);
  if (item.failure) return item.failure;
  if (failure) return failure;
  const { after, expectedVersion } = data;
  const target = { entity: "project" as const, id: item.data, expectedVersion };

  return changeItem(by, db, target, async (change, project) => {
    if (after === project.id) return invalid("sibling_not_found");
    if (after === undefined) return;
    if (await isPlacedAfter(change.read, projects, undefined, project.id, after)) return;
    const place = { id: project.id, after };
    const position = await positionIn(change.read, projects, undefined, place);
    if (position === null) return invalid("sibling_not_found");
    await change.update("move", "project", [project.id], { position });
  });
}

/** Also takes the tasks of the project into the trash. */
export function trashProject(by: Author, id: string, input: unknown = {}, db: Database = getDb()) {
  return projectAction(
    by,
    id,
    input,
    db,
    async (change, project) => {
      const rows = await change.read
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.projectId, project.id), notTrashed(tasks)));
      await change.update("trash", "project", [project.id], { deletedAt: change.now });
      await change.update(
        "trash",
        "task",
        rows.map((row) => row.id),
        { deletedAt: change.now, trashedWith: project.id },
      );
    },
    { done: (project) => !!project.deletedAt },
  );
}

/** Restores the project and the tasks that went into the trash with it. */
export function restoreProject(
  by: Author,
  id: string,
  input: unknown = {},
  db: Database = getDb(),
) {
  return projectAction(
    by,
    id,
    input,
    db,
    async (change, project) => {
      const rows = await change.read
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.trashedWith, project.id));
      await change.update("restore", "project", [project.id], { deletedAt: null });
      await change.update(
        "restore",
        "task",
        rows.map((row) => row.id),
        { deletedAt: null, trashedWith: null },
      );
    },
    { done: (project) => !project.deletedAt },
  );
}

export async function listProjects(
  _by: Author,
  filter: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<Project[]>> {
  const { data, failure } = parse(listProjectsSchema, filter);
  if (failure) return failure;
  return withoutQueryDetails(async () =>
    ok(
      await db
        .select()
        .from(projects)
        .where(
          and(notTrashed(projects), data.includeArchived ? undefined : isNull(projects.archivedAt)),
        )
        .orderBy(asc(projects.position), asc(projects.id)),
    ),
  );
}

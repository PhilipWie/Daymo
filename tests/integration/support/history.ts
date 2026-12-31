// What the tests of the history and of undoing share.
import { expect } from "vitest";

import type { Author } from "@/server/services/actor";
import { listHistory } from "@/server/services/history";
import * as projects from "@/server/services/projects";
import { loadItem, loadItems } from "@/server/services/records";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";
import { undoChange } from "@/server/services/undo";

import { openServiceDatabase, value } from "./services";
import { ui } from "./authors";

export type ServiceDatabase = Awaited<ReturnType<typeof openServiceDatabase>>;

/** The services with the database of the test, and the change that each made. */
export function helpers(database: () => ServiceDatabase) {
  const db = () => database().db;
  const query = async <T extends object = Record<string, unknown>>(text: string) =>
    (await database().pool.query<T>(text)).rows;

  /** The value and the change of an action that must be `ok` and write something. */
  async function done<T>(result: Promise<{ status: string }>) {
    const found = (await result) as { status: string; value: T; changeId?: string | null };
    expect(found).toMatchObject({ status: "ok" });
    expect(found.changeId).toBeTruthy();
    return { value: found.value, changeId: found.changeId! };
  }

  const task = async (input: object = {}) =>
    value(await tasks.createTask(ui, { title: "Task", ...input }, db()));
  const project = async (input: object = {}) =>
    value(await projects.createProject(ui, { name: "Project", ...input }, db()));
  const tag = async (name: string) => value(await tags.createTag(ui, { name }, db()));

  const getTask = async (id: string) => (await loadItem(db(), "task", id))!;
  const getProject = async (id: string) => (await loadItem(db(), "project", id))!;
  const getTag = (id: string) => loadItem(db(), "tag", id);

  const undo = (changeId: string, by: Author = ui) => undoChange(by, changeId, db());
  const undone = (changeId: string, by: Author = ui) =>
    done<{ undone: string }>(undo(changeId, by));
  const history = async (input: object = {}) => value(await listHistory(ui, input, db()));
  const entry = async (changeId: string) =>
    (await history({ limit: 100 })).entries.find((found) => found.changeId === changeId)!;

  /** Everything that there is, without what every write counts up. */
  async function content() {
    const items: Record<string, Record<string, unknown>> = {};
    for (const [entity, table] of [
      ["task", "tasks"],
      ["project", "projects"],
      ["tag", "tags"],
    ] as const) {
      const ids = (await query<{ id: string }>(`select id from ${table}`)).map((row) => row.id);
      for (const item of await loadItems(db(), entity, ids)) {
        const copy = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
        delete copy.version;
        delete copy.updatedAt;
        items[item.id] = copy;
      }
    }
    return items;
  }

  const auditCount = async () =>
    Number((await query<{ n: string }>("select count(*) as n from audit_log"))[0]!.n);

  /** Deletes what is in the trash for good. */
  const emptyTrash = async () => {
    const { mark } = value(await trash.listTrash(ui, {}, db()));
    return done(trash.emptyTrash(ui, { mark }, db()));
  };

  return {
    db,
    query,
    done,
    task,
    project,
    tag,
    getTask,
    getProject,
    getTag,
    undo,
    undone,
    history,
    entry,
    content,
    auditCount,
    emptyTrash,
  };
}

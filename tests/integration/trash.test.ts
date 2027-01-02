// The trash and deleting for good, against a real database.
import { escapeIdentifier } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Author } from "@/server/services/actor";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

import { openServiceDatabase, value } from "./support/services";
import { mcp, system, ui } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const query = async <T extends object = Record<string, unknown>>(text: string) =>
  (await database.pool.query<T>(text)).rows;
const unknownId = "0198a000-0000-7000-8000-000000000000";

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

const task = async (title: string, input: object = {}) =>
  value(await tasks.createTask(ui, { title, ...input }, db()));
const project = async (name: string) =>
  value(await projects.createProject(ui, { name }, db()));
const trashTask = async (id: string) => value(await tasks.trashTask(ui, id, {}, db()));
const trashProject = async (id: string) =>
  value(await projects.trashProject(ui, id, {}, db()));
const list = async (input: object = {}) => value(await trash.listTrash(ui, input, db()));
const entry = async (id: string) => (await list()).entries.find((found) => found.id === id)!;
const titles = async () => (await list()).entries.map((found) => found.title);
const deleteTask = async (id: string) =>
  trash.deleteTaskForGood(ui, id, { mark: (await entry(id)).mark }, db());
const deleteProject = async (id: string) =>
  trash.deleteProjectForGood(ui, id, { mark: (await entry(id)).mark }, db());
const empty = async () => trash.emptyTrash(ui, { mark: (await list()).mark }, db());

/** The tasks that exist at all, by title. */
const stored = async () =>
  Object.fromEntries(
    (
      await query<{ title: string; parent: string | null; project: string | null; trashed: boolean }>(
        `select t.title, p.title as parent, j.name as project, t.deleted_at is not null as trashed
         from tasks t left join tasks p on p.id = t.parent_id
         left join projects j on j.id = t.project_id order by t.title`,
      )
    ).map(({ title, ...rest }) => [title, rest]),
  );

/** Every column of the database that can hold text, and whether it holds `text`. */
async function places(text: string) {
  const columns = await query<{ table_schema: string; table_name: string; column_name: string }>(
    `select table_schema, table_name, column_name from information_schema.columns
     where table_schema not in ('pg_catalog', 'information_schema')
       and data_type in ('text', 'jsonb', 'json', 'character varying', 'character', 'ARRAY')`,
  );
  // So that an empty search cannot pass.
  expect(columns.map((c) => `${c.table_name}.${c.column_name}`)).toEqual(
    expect.arrayContaining(["tasks.title", "tasks.notes", "projects.name", "audit_log.before"]),
  );
  const found: string[] = [];
  for (const { table_schema, table_name, column_name } of columns) {
    const { rowCount } = await database.pool.query(
      `select 1 from ${escapeIdentifier(table_schema)}.${escapeIdentifier(table_name)}
       where strpos(${escapeIdentifier(column_name)}::text, $1) > 0 limit 1`,
      [text],
    );
    if (rowCount) found.push(`${table_name}.${column_name}`);
  }
  return found.sort();
}

describe("a task and a project with the same ID", () => {
  it.each(["task", "project"] as const)("deletes only the %s", async (kind) => {
    const id = unknownId;
    await task("Demo task", { id });
    // No service gives an ID twice, so the database does.
    const { id: other } = await project("Demo project");
    await query(`update projects set id = '${id}' where id = '${other}'`);
    await trashTask(id);
    await trashProject(id);
    const { mark } = (await list()).entries.find((found) => found.kind === kind)!;
    const remove = kind === "task" ? trash.deleteTaskForGood : trash.deleteProjectForGood;

    expect(await remove(ui, id, { mark }, db())).toMatchObject({ status: "ok" });
    expect(await titles()).toEqual([kind === "task" ? "Demo project" : "Demo task"]);
  });
});

describe("the list of the trash", () => {
  it("shows what the user put there, newest first, and counts what went along", async () => {
    const home = await project("Home");
    const inside = await task("In the project", { projectId: home.id });
    await task("Its subtask", { parentId: inside.id });
    const alone = await task("Alone");
    const parent = await task("Parent");
    const early = await task("Trashed early", { parentId: parent.id });
    await task("Goes along", { parentId: parent.id });
    await trashTask(early.id);
    await trashTask(alone.id);
    await trashTask(parent.id);
    await trashProject(home.id);

    const result = await list();

    expect(result.entries).toMatchObject([
      {
        kind: "project",
        title: "Home",
        tasks: 2,
        projectId: null,
        parentId: null,
        projectColor: home.color,
      },
      { kind: "task", title: "Parent", tasks: 1, parentTitle: null },
      // Of the Inbox.
      { kind: "task", title: "Alone", tasks: 0, projectColor: null },
      { kind: "task", title: "Trashed early", tasks: 0, parentTitle: "Parent" },
    ]);
    expect(result.total).toEqual({ projects: 1, tasks: 6, events: 0 });
    expect(result.hasMore).toBe(false);
    expect(result.entries[0]!.deletedAt).toBeInstanceOf(Date);
  });

  it("names the project of a task, and loads in pages", async () => {
    const home = await project("Home");
    for (const title of ["one", "two", "three"]) {
      await trashTask((await task(title, { projectId: home.id })).id);
    }

    const first = await list({ limit: 2 });
    expect(first.entries.map((found) => found.title)).toEqual(["three", "two"]);
    expect(first.entries[0]!.projectName).toBe("Home");
    expect(first.entries[0]!.projectColor).toBe(home.color);
    expect(first.hasMore).toBe(true);
    // The counts and the mark are of the whole trash.
    expect(first.total).toEqual({ projects: 0, tasks: 3, events: 0 });
    expect(first.mark).toBe((await list()).mark);
    expect((await list({ limit: 3 })).hasMore).toBe(false);
    // So are the entries that a confirmation compares.
    expect(first.all).toHaveLength(3);
    expect(first.all.slice(0, 2).map((root) => root.mark)).toEqual(
      first.entries.map((found) => found.mark),
    );
    expect(await trash.listTrash(ui, { limit: 0 }, db())).toMatchObject({ status: "invalid" });
  });
});

describe("restoring", () => {
  it("brings back subtasks, tags and the tasks of a project", async () => {
    const home = await project("Home");
    const label = value(await tags.createTag(ui, { name: "label" }, db()));
    const parent = await task("Parent", { projectId: home.id, tagIds: [label.id] });
    await task("Sub", { parentId: parent.id, tagIds: [label.id] });
    const before = await stored();
    await trashProject(home.id);

    value(await projects.restoreProject(ui, home.id, {}, db()));

    expect(await stored()).toEqual(before);
    expect(await query("select count(*)::int as n from task_tags")).toEqual([{ n: 2 }]);
    expect((await list()).entries).toEqual([]);
  });

  it("works when the project and the parent are gone for good", async () => {
    const home = await project("Home");
    const parent = await task("Parent", { projectId: home.id });
    const sub = await task("Sub", { parentId: parent.id });
    await trashTask(sub.id);
    await trashProject(home.id);
    value(await deleteProject(home.id));

    expect((await entry(sub.id)).parentId).toBeNull();
    const restored = value(await tasks.restoreTask(ui, sub.id, {}, db()));

    expect(restored).toMatchObject({ parentId: null, projectId: null, deletedAt: null });
  });

  it("goes to the Inbox while the project is still in the trash", async () => {
    const home = await project("Home");
    const one = await task("One", { projectId: home.id });
    await trashTask(one.id);
    await trashProject(home.id);

    const restored = value(await tasks.restoreTask(ui, one.id, {}, db()));

    expect(restored.projectId).toBeNull();
  });
});

describe("deleting a task for good", () => {
  it("takes the subtasks that went with it, and their tags", async () => {
    const label = value(await tags.createTag(ui, { name: "label" }, db()));
    const parent = await task("Parent", { tagIds: [label.id] });
    await task("Sub", { parentId: parent.id, tagIds: [label.id] });
    await task("Other", { tagIds: [label.id] });
    await trashTask(parent.id);

    const result = await deleteTask(parent.id);

    expect(result).toMatchObject({ status: "ok", value: { projects: 0, tasks: 2 } });
    expect(Object.keys(await stored())).toEqual(["Other"]);
    expect(await query("select count(*)::int as n from task_tags")).toEqual([{ n: 1 }]);
    // The tag stays.
    expect(await query("select name from tags")).toEqual([{ name: "label" }]);
  });

  it("keeps a subtask that was put into the trash on its own, as a normal task", async () => {
    const home = await project("Home");
    const parent = await task("Parent", { projectId: home.id });
    const early = await task("Early", { parentId: parent.id });
    await trashTask(early.id);
    await trashTask(parent.id);

    value(await deleteTask(parent.id));

    expect(await stored()).toEqual({ Early: { parent: null, project: "Home", trashed: true } });
    expect(await titles()).toEqual(["Early"]);
    expect(
      await query(`select action, before->>'title' as title from audit_log
                   where entity_id = '${early.id}' order by seq desc limit 1`),
    ).toEqual([{ action: "move", title: "Early" }]);
  });

  it("deletes a subtask alone and leaves the live parent", async () => {
    const parent = await task("Parent");
    const sub = await task("Sub", { parentId: parent.id });
    await trashTask(sub.id);

    value(await deleteTask(sub.id));

    expect(Object.keys(await stored())).toEqual(["Parent"]);
  });
});

describe("deleting a project for good", () => {
  it("takes the tasks that went with it and keeps what was trashed earlier", async () => {
    const home = await project("Home");
    const parent = await task("Parent", { projectId: home.id });
    await task("Sub", { parentId: parent.id });
    const earlySub = await task("Early sub", { parentId: parent.id });
    const early = await task("Early", { projectId: home.id });
    await task("Early's sub", { parentId: early.id });
    await task("Inbox");
    await trashTask(earlySub.id);
    await trashTask(early.id);
    await trashProject(home.id);
    expect((await entry(home.id)).tasks).toBe(2);

    const result = await deleteProject(home.id);

    expect(result).toMatchObject({ status: "ok", value: { projects: 1, tasks: 2 } });
    expect(await stored()).toEqual({
      Early: { parent: null, project: null, trashed: true },
      "Early sub": { parent: null, project: null, trashed: true },
      "Early's sub": { parent: "Early", project: null, trashed: true },
      Inbox: { parent: null, project: null, trashed: false },
    });
    expect((await titles()).sort()).toEqual(["Early", "Early sub"]);
    expect((await entry(early.id)).tasks).toBe(1);
    expect(await query("select * from projects")).toEqual([]);
    // And they can still be restored.
    value(await tasks.restoreTask(ui, early.id, {}, db()));
    expect((await stored())["Early's sub"]).toMatchObject({ trashed: false });
  });

  it("leaves a task that was restored from it in the Inbox", async () => {
    const home = await project("Home");
    const one = await task("One", { projectId: home.id });
    await trashProject(home.id);
    value(await tasks.restoreTask(ui, one.id, {}, db()));

    value(await deleteProject(home.id));

    expect(await stored()).toEqual({ One: { parent: null, project: null, trashed: false } });
  });

  it("does not come back when the request to create it is repeated", async () => {
    value(await projects.createProject(ui, { id: unknownId, name: "Home" }, db()));
    await trashProject(unknownId);
    value(await deleteProject(unknownId));
    const before = await query("select count(*)::int as n from audit_log");

    const again = await projects.createProject(ui, { id: unknownId, name: "Home" }, db());

    expect(again).toEqual({ status: "not_found" });
    expect(await query("select * from projects")).toEqual([]);
    expect(await query("select count(*)::int as n from audit_log")).toEqual(before);
  });
});

describe("emptying the trash", () => {
  it("deletes everything in it and nothing else", async () => {
    const home = await project("Home");
    await project("Kept project");
    await task("Kept");
    const parent = await task("Parent", { projectId: home.id });
    const early = await task("Early", { parentId: parent.id });
    await trashTask(early.id);
    await trashProject(home.id);

    const result = await empty();

    expect(result).toMatchObject({ status: "ok", value: { projects: 1, tasks: 2 } });
    expect(Object.keys(await stored())).toEqual(["Kept"]);
    expect(await query("select name from projects")).toEqual([{ name: "Kept project" }]);
    expect(await list()).toMatchObject({ entries: [], total: { projects: 0, tasks: 0, events: 0 } });
    expect(await empty()).toMatchObject({ status: "ok", changeId: null });
  });

  it.each([
    ["an item was added", async () => trashTask((await task("Late")).id)],
    [
      "an item was restored",
      async (ids: { one: string }) => value(await tasks.restoreTask(ui, ids.one, {}, db())),
    ],
    [
      "a task that went along was restored",
      async (ids: { sub: string }) => value(await tasks.restoreTask(ui, ids.sub, {}, db())),
    ],
  ])("deletes nothing if %s in the meantime", async (_, meanwhile) => {
    const one = await task("One");
    const parent = await task("Parent");
    const sub = await task("Sub", { parentId: parent.id });
    await trashTask(one.id);
    await trashTask(parent.id);
    const seen = await list();
    const parentMark = seen.entries.find((found) => found.id === parent.id)!.mark;
    await meanwhile({ one: one.id, sub: sub.id });
    const before = await stored();

    const result = await trash.emptyTrash(ui, { mark: seen.mark }, db());

    expect(result).toMatchObject({ status: "conflict" });
    expect(await stored()).toEqual(before);
    // The current mark is in the answer.
    if (result.status === "conflict") expect(result.current.mark).toBe((await list()).mark);
    // The entry of the parent only changed if the restored task was part of it.
    const single = await trash.deleteTaskForGood(ui, parent.id, { mark: parentMark }, db());
    expect(single.status).toBe(_ === "a task that went along was restored" ? "conflict" : "ok");
  });
});

describe("who and what may be deleted for good", () => {
  it.each<Author>([mcp(), system, mcp(unknownId)])(
    "rejects %j",
    async (by) => {
      const home = await project("Home");
      const one = await task("One");
      await trashTask(one.id);
      await trashProject(home.id);
      const seen = await list();
      const audit = await query("select * from audit_log order by seq");
      const mark = { mark: seen.mark };

      for (const result of [
        await trash.deleteTaskForGood(by, one.id, { mark: (await entry(one.id)).mark }, db()),
        await trash.deleteProjectForGood(by, home.id, { mark: (await entry(home.id)).mark }, db()),
        await trash.emptyTrash(by, mark, db()),
        // Before anything else is looked at.
        await trash.emptyTrash(by, {}, db()),
      ]) {
        expect(result).toEqual({ status: "forbidden" });
      }
      expect((await list()).mark).toBe(seen.mark);
      expect(await query("select * from audit_log order by seq")).toEqual(audit);
    },
  );

  it("accepts only own entries of the trash", async () => {
    const home = await project("Home");
    const live = await task("Live");
    const parent = await task("Parent", { projectId: home.id });
    const mark = (await list()).mark;
    const ofTask = (id: string) => trash.deleteTaskForGood(ui, id, { mark }, db());

    expect(await ofTask(live.id)).toEqual({ status: "invalid", reason: "not_in_trash" });
    expect(await trash.deleteProjectForGood(ui, home.id, { mark }, db())).toEqual({
      status: "invalid",
      reason: "not_in_trash",
    });
    await trashProject(home.id);
    expect(await ofTask(parent.id)).toEqual({
      status: "invalid",
      reason: "part_of_another_entry",
    });
    expect(await ofTask(unknownId)).toEqual({ status: "not_found" });
    // A project is not a task.
    expect(await ofTask(home.id)).toEqual({ status: "not_found" });
    expect(await ofTask("nonsense")).toMatchObject({ status: "invalid" });
    expect(await trash.emptyTrash(ui, {}, db())).toMatchObject({ reason: "invalid_input" });
    expect(Object.keys(await stored())).toHaveLength(2);
  });
});

describe("the history after deleting for good", () => {
  it("keeps who did what when, without any content", async () => {
    const home = await project("secret-project-name");
    const label = value(await tags.createTag(ui, { name: "stays" }, db()));
    const parent = await task("secret-title", {
      projectId: home.id,
      notes: "secret-notes",
      tagIds: [label.id],
    });
    const sub = await task("secret-subtask", { parentId: parent.id });
    value(await tasks.updateTask(ui, parent.id, { title: "secret-second-title" }, db()));
    value(await tasks.completeTask(mcp(), parent.id, {}, db()));
    value(await projects.updateProject(ui, home.id, { name: "secret-new-name" }, db()));
    await task("unrelated");
    await trashProject(home.id);
    expect(await places("secret-")).toEqual(
      expect.arrayContaining(["audit_log.after", "audit_log.before", "tasks.title"]),
    );
    const before = await query<{ id: string }>("select id from audit_log order by seq");

    const result = value(await empty());

    expect(result).toMatchObject({ projects: 1, tasks: 2 });
    expect(await places("secret-")).toEqual([]);
    const rows = await query<{ entity_id: string; action: string; actor: string; empty: boolean }>(
      `select entity_id, action, actor, before is null and after is null as empty, created_at
       from audit_log order by seq`,
    );
    for (const id of [home.id, parent.id, sub.id]) {
      const own = rows.filter((row) => row.entity_id === id);
      expect(own.every((row) => row.empty)).toBe(true);
      expect(own.at(-1)).toMatchObject({ action: "delete", actor: "ui" });
      expect(own.length).toBeGreaterThan(2);
    }
    // Every other row keeps at least one side.
    const others = rows.filter((row) => ![home.id, parent.id, sub.id].includes(row.entity_id));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((row) => !row.empty)).toBe(true);
    // No earlier row is lost.
    expect(rows).toHaveLength(before.length + 3);
  });
});

describe("at the same time", () => {
  it("either restores or deletes an item, never both", async () => {
    for (let round = 0; round < 10; round++) {
      await database.clear();
      const parent = await task("Parent");
      await task("Sub", { parentId: parent.id });
      await trashTask(parent.id);
      const mark = (await entry(parent.id)).mark;
      const restore = () => tasks.restoreTask(ui, parent.id, {}, db());
      const remove = () => trash.deleteTaskForGood(ui, parent.id, { mark }, db());

      const [first, second] = await Promise.all(
        round % 2 ? [restore(), remove()] : [remove(), restore()],
      );

      const left = Object.values(await stored());
      if (left.length === 0) {
        expect([first.status, second.status].sort()).toEqual(["not_found", "ok"]);
      } else {
        expect(left).toHaveLength(2);
        expect(left.every((found) => !found.trashed)).toBe(true);
        expect([first.status, second.status].sort()).toEqual(["invalid", "ok"]);
      }
    }
  });

  it("deletes once, however often it is asked", async () => {
    const one = await task("One");
    await trashTask(one.id);
    const mark = (await list()).mark;

    const results = await Promise.all(
      Array.from({ length: 4 }, () => trash.emptyTrash(ui, { mark }, db())),
    );

    expect(results.filter((result) => result.status === "ok")).toHaveLength(1);
    expect(results.filter((result) => result.status === "conflict")).toHaveLength(3);
    expect(await query("select count(*)::int as n from audit_log where action = 'delete'")).toEqual(
      [{ n: 1 }],
    );
  });
});

describe("repeating tasks in the trash", () => {
  const everyDay = { dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" };
  const complete = async (id: string) => tasks.completeTask(ui, id, {}, db());
  const reopen = async (id: string) => tasks.reopenTask(ui, id, {}, db());
  const nextOf = async (id: string) =>
    (await query<{ id: string }>(`select id from tasks where previous_id = '${id}'`))[0]?.id;

  /** A completed repeating task with a subtask, and its next occurrence. */
  async function series(input: object = {}) {
    const first = await task("secret-series", { ...everyDay, ...input });
    await task("secret-part", { parentId: first.id });
    value(await complete(first.id));
    return { first, next: (await nextOf(first.id))! };
  }

  it("shows a taken back occurrence as an entry, which can be deleted for good", async () => {
    const { first, next } = await series();
    value(await reopen(first.id));

    expect(await list()).toMatchObject({
      entries: [{ id: next, withdrawn: true, tasks: 1, alsoDeleted: 0 }],
      total: { projects: 0, tasks: 2, events: 0 },
    });
    value(await deleteTask(next));

    expect(Object.keys(await stored())).toEqual(["secret-part", "secret-series"]);
    // Completing again continues the series.
    expect(await complete(first.id)).toMatchObject({ nextOccurrence: { outcome: "created" } });
    expect(await nextOf(first.id)).not.toBe(next);
  });

  it("empties also what only reopening put into the trash", async () => {
    const { first } = await series();
    value(await reopen(first.id));

    expect(value(await empty())).toMatchObject({ projects: 0, tasks: 2 });
    expect((await list()).total).toEqual({ projects: 0, tasks: 0, events: 0 });
    value(await complete(first.id));
    expect(await nextOf(first.id)).toBeDefined();
  });

  it("deletes a taken back occurrence with its previous one, without any text", async () => {
    const { first, next } = await series();
    value(await reopen(first.id));
    await trashTask(first.id);

    // Restoring brings the subtask back, not the two of the next occurrence.
    expect(await list()).toMatchObject({
      entries: [{ id: first.id, withdrawn: false, tasks: 1, alsoDeleted: 2 }],
      total: { projects: 0, tasks: 4, events: 0 },
    });
    const { mark } = await list();
    expect(await trash.deleteTaskForGood(ui, next, { mark }, db())).toEqual({
      status: "invalid",
      reason: "part_of_another_entry",
    });
    value(await tasks.restoreTask(ui, first.id, {}, db()));
    expect((await list()).entries).toMatchObject([{ id: next, withdrawn: true }]);

    await trashTask(first.id);
    expect(value(await deleteTask(first.id))).toMatchObject({ tasks: 4 });
    expect(await stored()).toEqual({});
    expect(await places("secret-")).toEqual([]);
  });

  it("counts a taken back occurrence of a project, which restoring leaves", async () => {
    const home = await project("Home");
    const { first, next } = await series({ projectId: home.id });
    value(await reopen(first.id));
    await trashProject(home.id);

    expect(await list()).toMatchObject({
      entries: [{ kind: "project", tasks: 2, alsoDeleted: 2 }],
      total: { projects: 1, tasks: 4, events: 0 },
    });
    value(await projects.restoreProject(ui, home.id, {}, db()));
    expect((await list()).entries).toMatchObject([{ id: next }]);

    await trashProject(home.id);
    value(await deleteProject(home.id));
    expect(await stored()).toEqual({});
  });

  it("moves a taken back occurrence to the Inbox when only its project goes", async () => {
    const home = await project("Home");
    const { first, next } = await series({ projectId: home.id });
    value(await reopen(first.id));
    value(await tasks.moveTask(ui, first.id, { projectId: null }, db()));
    await trashProject(home.id);

    value(await deleteProject(home.id));

    expect((await list()).entries).toMatchObject([{ id: next, projectId: null }]);
  });

  it.each(["live", "in the trash"])(
    "records that the previous one of a task that is %s is gone",
    async (state) => {
      const { first, next } = await series();
      if (state !== "live") await trashTask(next);
      await trashTask(first.id);

      value(await deleteTask(first.id));

      expect(await query(`select previous_id from tasks where id = '${next}'`)).toEqual([
        { previous_id: null },
      ]);
      const [row] = await query(
        `select action, before->>'previousId' as was, after->>'previousId' as now
         from audit_log where entity_id = '${next}' order by seq desc limit 1`,
      );
      expect(row).toEqual({ action: "update", was: first.id, now: null });
    },
  );

  it("does not bring back an occurrence that the user deleted for good", async () => {
    const { first, next } = await series();
    await trashTask(next);
    value(await deleteTask(next));
    value(await reopen(first.id));

    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");
    expect(await nextOf(first.id)).toBeUndefined();
  });

  it("copes with a copied subtask that was deleted for good", async () => {
    const { first, next } = await series();
    const [copy] = await query<{ id: string }>(`select id from tasks where parent_id = '${next}'`);
    await trashTask(copy!.id);
    value(await deleteTask(copy!.id));

    expect(await reopen(first.id)).toMatchObject({ nextOccurrence: { outcome: "kept" } });
  });

  it("copes with a subtask of the previous one that was deleted for good", async () => {
    const { first, next } = await series();
    const [part] = await query<{ id: string }>(
      `select id from tasks where parent_id = '${first.id}'`,
    );
    await trashTask(part!.id);
    value(await deleteTask(part!.id));

    expect(await reopen(first.id)).toMatchObject({
      nextOccurrence: { id: next, outcome: "trashed" },
    });
  });
});

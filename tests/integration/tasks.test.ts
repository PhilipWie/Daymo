import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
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

const task = async (input: object = {}) =>
  value(await tasks.createTask("ui", { title: "Task", ...input }, db()));
const project = async (name = "Project") =>
  value(await projects.createProject("ui", { name }, db()));
const get = async (id: string) => value(await tasks.getTask("ui", id, db()));
const list = async (projectId: string | null = null) =>
  value(await tasks.listTasks("ui", { projectId }, db())).map((item) => item.title);
const subtasks = async (parentId: string) =>
  value(await tasks.listTasks("ui", { parentId }, db())).map((item) => item.title);
const move = async (id: string, input: object) => tasks.moveTask("ui", id, input, db());
const complete = async (id: string) => value(await tasks.completeTask("ui", id, {}, db()));
const trash = async (id: string) => value(await tasks.trashTask("ui", id, {}, db()));
const restore = async (id: string) => value(await tasks.restoreTask("ui", id, {}, db()));
const auditCount = async () =>
  Number((await database.pool.query("select count(*) from audit_log")).rows[0].count);

describe("tasks", () => {
  it("are created, edited and versioned", async () => {
    const created = await task({
      title: " Water the plants ",
      notes: "Balcony too",
      priority: "high",
      dueDate: "2028-02-29",
      dueTime: "08:30",
      estimateMinutes: 15,
    });
    expect(created).toMatchObject({
      title: "Water the plants",
      status: "open",
      priority: "high",
      dueDate: "2028-02-29",
      dueTime: "08:30:00",
      version: 1,
      projectId: null,
      completedAt: null,
      deletedAt: null,
    });

    const result = await tasks.updateTask("ui", created.id, { priority: "low" }, db());

    expect(value(result)).toMatchObject({ priority: "low", title: "Water the plants", version: 2 });
    expect(value(result).updatedAt.getTime()).toBeGreaterThan(created.updatedAt.getTime());
  });

  it("changes nothing and records nothing without an effect", async () => {
    const created = await task({ dueDate: "2027-01-02", dueTime: "10:00" });
    const before = await auditCount();

    for (const result of [
      await tasks.updateTask("ui", created.id, {}, db()),
      await tasks.updateTask("ui", created.id, { dueTime: "10:00", title: " Task " }, db()),
      await tasks.reopenTask("ui", created.id, {}, db()),
      await tasks.restoreTask("ui", created.id, {}, db()),
      await move(created.id, {}),
      await move(created.id, { after: null }),
      await move(created.id, { projectId: null }),
    ]) {
      expect(result).toMatchObject({ status: "ok", changeId: null, value: { version: 1 } });
    }
    expect(await auditCount()).toBe(before);
  });

  it("keeps a due time only with a due date", async () => {
    const without = await tasks.createTask("ui", { title: "a", dueTime: "10:00" }, db());
    expect(without).toEqual({ status: "invalid", reason: "due_time_without_date" });

    const created = await task({ dueDate: "2027-01-02", dueTime: "10:00" });
    const cleared = await tasks.updateTask("ui", created.id, { dueDate: null }, db());
    expect(value(cleared)).toMatchObject({ dueDate: null, dueTime: null });

    const added = await tasks.updateTask("ui", created.id, { dueTime: "11:00" }, db());
    expect(added).toEqual({ status: "invalid", reason: "due_time_without_date" });
  });

  it("sorts priorities from none to high", async () => {
    for (const priority of ["high", "none", "medium", "low"]) await task({ priority });

    const { rows } = await database.pool.query("select priority from tasks order by priority");

    expect(rows.map((row) => row.priority)).toEqual(["none", "low", "medium", "high"]);
  });

  it("returns the current state instead of overwriting a newer version", async () => {
    const created = await task();
    await tasks.updateTask("ui", created.id, { title: "First", expectedVersion: 1 }, db());
    const before = await auditCount();

    for (const result of [
      await tasks.updateTask("ui", created.id, { title: "Second", expectedVersion: 1 }, db()),
      await tasks.completeTask("ui", created.id, { expectedVersion: 1 }, db()),
      await tasks.trashTask("ui", created.id, { expectedVersion: 1 }, db()),
      await move(created.id, { after: null, expectedVersion: 1 }),
    ]) {
      expect(result).toMatchObject({ status: "conflict", current: { title: "First", version: 2 } });
    }
    expect((await get(created.id)).title).toBe("First");
    expect(await auditCount()).toBe(before);
  });

  it("answers invalid input and unknown items without throwing", async () => {
    const created = await task();

    expect(await tasks.createTask("ui", { title: " " }, db())).toEqual({
      status: "invalid",
      reason: "invalid_input",
      fields: ["title"],
    });
    expect(await tasks.getTask("ui", "nonsense", db())).toMatchObject({ status: "invalid" });
    expect(await tasks.getTask("ui", unknownId, db())).toEqual({ status: "not_found" });
    expect(await tasks.restoreTask("ui", unknownId, {}, db())).toEqual({ status: "not_found" });
    expect(await tasks.createTask("ui", { title: "a", projectId: unknownId }, db())).toEqual({
      status: "invalid",
      reason: "project_not_found",
    });
    expect(await tasks.createTask("ui", { title: "a", parentId: unknownId }, db())).toEqual({
      status: "invalid",
      reason: "parent_not_found",
    });
    expect(await tasks.createTask("ui", { title: "a", tagIds: [unknownId] }, db())).toEqual({
      status: "invalid",
      reason: "tag_not_found",
    });
    expect(await move(created.id, { after: unknownId })).toEqual({
      status: "invalid",
      reason: "sibling_not_found",
    });
    expect(await move(created.id, { after: created.id })).toMatchObject({ status: "invalid" });
  });

  it("names unknown keys and the fields of a union, but no values", async () => {
    const unknown = { title: "a", ["k".repeat(80)]: "secret-marker", color: "secret-marker" };
    expect(await tasks.createTask("ui", unknown, db())).toEqual({
      status: "invalid",
      reason: "invalid_input",
      fields: ["k".repeat(50), "color"],
    });
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`k${index}`, 1]));
    const result = await tasks.createTask("ui", { title: "a", ...many }, db());
    expect((result as { fields: string[] }).fields).toHaveLength(10);
    expect(await tasks.listTasks("ui", { other: 1 }, db())).toMatchObject({
      fields: ["projectId", "other", "parentId"],
    });
  });

  it("keeps content out of errors", async () => {
    const reject = "add constraint test_reject check (false) not valid";
    await database.pool.query(`alter table tasks ${reject}`);
    try {
      const failed = tasks.createTask("ui", { title: "secret-title-marker" }, db());

      await expect(failed).rejects.toThrow(/^Database query failed \(23514\)\.$/);
    } finally {
      await database.pool.query("alter table tasks drop constraint test_reject");
    }
  });
});

describe("order", () => {
  async function three() {
    return [await task({ title: "a" }), await task({ title: "b" }), await task({ title: "c" })];
  }

  it("moves one task between its neighbours and changes only that one", async () => {
    const [a, b, c] = await three();

    const moved = value(await move(c!.id, { after: a!.id }));

    expect(moved.position).toBe("1.5");
    expect(await list()).toEqual(["a", "c", "b"]);
    expect(await get(a!.id)).toEqual(a);
    expect(await get(b!.id)).toEqual(b);
  });

  it("moves to the start and to the end", async () => {
    const [a, b, c] = await three();

    await move(c!.id, { after: null });
    expect(await list()).toEqual(["c", "a", "b"]);
    await move(c!.id, { after: b!.id });
    expect(await list()).toEqual(["a", "b", "c"]);
    await move(a!.id, { after: c!.id });
    expect(await list()).toEqual(["b", "c", "a"]);
  });

  it("finds room between the same neighbours again and again", async () => {
    const [a, b, c] = await three();

    for (let round = 0; round < 80; round++) {
      const next = round % 2 === 0 ? c! : b!;
      value(await move(next.id, { after: a!.id }));
    }

    expect(await list()).toEqual(["a", "b", "c"]);
    const { rows } = await database.pool.query("select count(distinct position) from tasks");
    expect(rows[0].count).toBe("3");
  });

  it("does not give a new task the position of one in the trash", async () => {
    const [a, b, c] = await three();
    await trash(a!.id);
    await move(c!.id, { after: null });

    await restore(a!.id);

    expect(await list()).toEqual(["c", "a", "b"]);
    expect((await get(c!.id)).position).not.toBe((await get(a!.id)).position);
    expect(b!.position).toBe("2");
  });
});

describe("subtasks", () => {
  it("have one level", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id });
    const other = await task();

    expect(await tasks.createTask("ui", { title: "a", parentId: child.id }, db())).toEqual({
      status: "invalid",
      reason: "parent_is_subtask",
    });
    expect(await move(other.id, { parentId: child.id })).toMatchObject({
      reason: "parent_is_subtask",
    });
    expect(await move(parent.id, { parentId: other.id })).toMatchObject({
      reason: "has_subtasks",
    });
    expect(await move(other.id, { parentId: other.id })).toMatchObject({
      reason: "parent_is_itself",
    });
  });

  it("belong to the project of their parent", async () => {
    const [home, work] = [await project("Home"), await project("Work")];
    const parent = await task({ title: "parent", projectId: home.id });
    const child = await task({ title: "child", parentId: parent.id });
    expect(child.projectId).toBe(home.id);
    const mismatch = { title: "a", parentId: parent.id, projectId: work.id };
    expect(await tasks.createTask("ui", mismatch, db())).toMatchObject({
      reason: "project_differs_from_parent",
    });

    value(await move(parent.id, { projectId: work.id }));
    expect((await get(child.id)).projectId).toBe(work.id);

    // Given a project of its own, a subtask becomes a normal task.
    const alone = value(await move(child.id, { projectId: home.id }));
    expect(alone).toMatchObject({ parentId: null, projectId: home.id });
    const again = value(await move(child.id, { parentId: parent.id }));
    expect(again).toMatchObject({ parentId: parent.id, projectId: work.id });
    expect(value(await move(child.id, { parentId: null }))).toMatchObject({
      parentId: null,
      projectId: work.id,
    });
    expect(await list(work.id)).toEqual(["parent", "child"]);
  });

  it("are completed with their parent in one action", async () => {
    const parent = await task();
    const open = await task({ parentId: parent.id });
    const earlier = await task({ parentId: parent.id });
    const { completedAt } = await complete(earlier.id);

    const result = await tasks.completeTask("ui", parent.id, {}, db());

    expect(value(result).status).toBe("completed");
    expect((await get(open.id)).status).toBe("completed");
    expect((await get(earlier.id)).completedAt).toEqual(completedAt);
    const { changeId } = result as { changeId: string };
    const { rows } = await database.pool.query(
      "select entity_id from audit_log where change_id = $1",
      [changeId],
    );
    expect(rows.map((row) => row.entity_id).sort()).toEqual([parent.id, open.id].sort());
  });

  it("reopen their parent, but are not reopened by it", async () => {
    const parent = await task();
    const [one, two] = [await task({ parentId: parent.id }), await task({ parentId: parent.id })];
    await complete(parent.id);

    value(await tasks.reopenTask("ui", one.id, {}, db()));
    expect((await get(parent.id)).status).toBe("open");
    expect((await get(two.id)).status).toBe("completed");

    await complete(parent.id);
    value(await tasks.reopenTask("ui", parent.id, {}, db()));
    expect((await get(one.id)).status).toBe("completed");
  });

  it("reopen a completed parent when an open one arrives", async () => {
    const reopens = async (arrive: (parentId: string) => Promise<unknown>) => {
      const parent = await task();
      await complete(parent.id);
      await arrive(parent.id);
      return (await get(parent.id)).status;
    };

    expect(await reopens((parentId) => task({ parentId }))).toBe("open");
    const open = await task();
    expect(await reopens((parentId) => move(open.id, { parentId }))).toBe("open");

    const parent = await task();
    const child = await task({ parentId: parent.id });
    await trash(child.id);
    await complete(parent.id);
    await restore(child.id);
    expect((await get(parent.id)).status).toBe("open");
  });
});

describe("versions", () => {
  const stale = { expectedVersion: 9 };
  const conflict = { status: "conflict", current: { version: expect.any(Number) } };

  it("are checked by every action on an existing item", async () => {
    const home = value(await projects.createProject("ui", { name: "Home" }, db()));
    const label = value(await tags.createTag("ui", { name: "label" }, db()));
    const item = await task();
    const trashed = await task();
    await trash(trashed.id);
    const before = await auditCount();

    for (const result of [
      await tasks.restoreTask("ui", trashed.id, stale, db()),
      await tags.renameTag("ui", label.id, { name: "other", ...stale }, db()),
      await tags.deleteTag("ui", label.id, stale, db()),
      await tags.assignTags("ui", item.id, { tagIds: [label.id], ...stale }, db()),
      await projects.moveProject("ui", home.id, { after: null, ...stale }, db()),
      await projects.trashProject("ui", home.id, stale, db()),
    ]) {
      expect(result).toMatchObject(conflict);
    }
    expect(await auditCount()).toBe(before);

    value(await projects.trashProject("ui", home.id, {}, db()));
    expect(await projects.restoreProject("ui", home.id, stale, db())).toMatchObject(conflict);
  });
});

describe("trash", () => {
  it("is left out of normal queries and actions", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id });
    await trash(parent.id);

    expect(await list()).toEqual([]);
    expect(await subtasks(parent.id)).toEqual([]);
    for (const id of [parent.id, child.id]) {
      expect(await tasks.getTask("ui", id, db())).toEqual({ status: "not_found" });
      expect(await tasks.updateTask("ui", id, { title: "x" }, db())).toEqual({
        status: "not_found",
      });
      expect(await tasks.completeTask("ui", id, {}, db())).toEqual({ status: "not_found" });
      expect(await move(id, { after: null })).toEqual({ status: "not_found" });
    }
    expect(await tasks.trashTask("ui", parent.id, {}, db())).toMatchObject({ changeId: null });
  });

  it.each(["task first", "project first"])(
    "restores a task trashed before its project, %s",
    async (order) => {
      const home = await project();
      const parent = await task({ title: "parent", projectId: home.id });
      await task({ title: "child", parentId: parent.id });
      await trash(parent.id);
      value(await projects.trashProject("ui", home.id, {}, db()));
      const restoreProject = async () =>
        value(await projects.restoreProject("ui", home.id, {}, db()));

      if (order === "task first") {
        expect(await restore(parent.id)).toMatchObject({ projectId: null });
        await restoreProject();
        expect(await list()).toEqual(["parent"]);
        expect(await list(home.id)).toEqual([]);
      } else {
        await restoreProject();
        // The project did not take it, so it stays in the trash.
        expect(await list(home.id)).toEqual([]);
        expect(await restore(parent.id)).toMatchObject({ projectId: home.id });
        expect(await list(home.id)).toEqual(["parent"]);
      }
      expect(await subtasks(parent.id)).toEqual(["child"]);
    },
  );

  it("brings back exactly the subtasks that the parent took along", async () => {
    const parent = await task();
    await task({ title: "taken", parentId: parent.id });
    const earlier = await task({ title: "earlier", parentId: parent.id });
    await trash(earlier.id);
    await trash(parent.id);

    await restore(parent.id);

    expect(await subtasks(parent.id)).toEqual(["taken"]);
  });

  it("makes a subtask a normal task when its parent is in the trash", async () => {
    const home = await project();
    const parent = await task({ title: "parent", projectId: home.id });
    const child = await task({ title: "child", parentId: parent.id });
    await trash(parent.id);

    expect(await restore(child.id)).toMatchObject({ parentId: null, projectId: home.id });
    await restore(parent.id);

    expect(await list(home.id)).toEqual(["parent", "child"]);
  });

  it("brings back exactly the tasks that the project took along", async () => {
    const home = await project();
    const parent = await task({ title: "parent", projectId: home.id });
    await task({ title: "child", parentId: parent.id });
    const earlier = await task({ title: "earlier", projectId: home.id });
    await trash(earlier.id);
    value(await projects.trashProject("ui", home.id, {}, db()));
    expect(await list(home.id)).toEqual([]);
    expect(await tasks.createTask("ui", { title: "a", projectId: home.id }, db())).toMatchObject({
      reason: "project_not_found",
    });

    value(await projects.restoreProject("ui", home.id, {}, db()));

    expect(await list(home.id)).toEqual(["parent"]);
    expect(await subtasks(parent.id)).toEqual(["child"]);
    expect(await tasks.getTask("ui", earlier.id, db())).toEqual({ status: "not_found" });
  });

  it("restores a task into the Inbox while its project is in the trash", async () => {
    const home = await project();
    const parent = await task({ title: "parent", projectId: home.id });
    const child = await task({ title: "child", parentId: parent.id });
    const earlier = await task({ title: "earlier", parentId: parent.id });
    await trash(earlier.id);
    value(await projects.trashProject("ui", home.id, {}, db()));

    expect(await restore(parent.id)).toMatchObject({ projectId: null });
    expect(await list()).toEqual(["parent"]);
    expect((await get(child.id)).projectId).toBeNull();
    expect(await restore(earlier.id)).toMatchObject({ parentId: parent.id, projectId: null });

    value(await projects.restoreProject("ui", home.id, {}, db()));
    expect(await list(home.id)).toEqual([]);
  });

  it("restores a single subtask of a trashed project as a task in the Inbox", async () => {
    const home = await project();
    const parent = await task({ projectId: home.id });
    const child = await task({ parentId: parent.id });
    value(await projects.trashProject("ui", home.id, {}, db()));

    expect(await restore(child.id)).toMatchObject({ parentId: null, projectId: null });
  });
});

describe("projects", () => {
  const names = async (includeArchived = false) =>
    value(await projects.listProjects("ui", { includeArchived }, db())).map((item) => item.name);

  it("are ordered, archived and renamed", async () => {
    const [, b, c] = [await project("a"), await project("b"), await project("c")];

    value(await projects.moveProject("ui", c.id, { after: null }, db()));
    expect(await names()).toEqual(["c", "a", "b"]);

    value(await projects.archiveProject("ui", b.id, {}, db()));
    expect(await names()).toEqual(["c", "a"]);
    expect(await names(true)).toEqual(["c", "a", "b"]);
    value(await projects.unarchiveProject("ui", b.id, {}, db()));
    expect(await names()).toEqual(["c", "a", "b"]);

    for (const after of [unknownId, b.id]) {
      if (after === b.id) value(await projects.trashProject("ui", b.id, {}, db()));
      expect(await projects.moveProject("ui", c.id, { after }, db())).toEqual({
        status: "invalid",
        reason: "sibling_not_found",
      });
    }
    value(await projects.restoreProject("ui", b.id, {}, db()));

    const stale = await projects.updateProject("ui", b.id, { name: "x", expectedVersion: 1 }, db());
    expect(stale).toMatchObject({ status: "conflict", current: { name: "b", version: 5 } });
  });
});

describe("tags", () => {
  const create = (name: string) => tags.createTag("ui", { name }, db());

  it.each([
    ["Garten", "GARTEN"],
    // Folding takes this letter apart. The second is its upper case form.
    ["\u0390", "\u0390".toUpperCase()],
    // Composed and decomposed.
    ["\u00dcbung", "u\u0308bung"],
    ["Stra\u00dfe", "STRASSE"],
  ])("treats %s and %s as the same name", async (first, second) => {
    const existing = value(await create(first));

    expect(await create(second)).toEqual({
      status: "invalid",
      reason: "tag_exists",
      existingId: existing.id,
    });
    // Also past the service.
    await expect(
      database.pool.query("insert into tags (name) values ($1)", [second]),
    ).rejects.toMatchObject({ constraint: "tags_name_unique" });
  });

  it("can change the case of their own name, but not take another one", async () => {
    const first = value(await create("garten"));
    value(await create("work"));

    expect(value(await tags.renameTag("ui", first.id, { name: "Garten" }, db())).name).toBe(
      "Garten",
    );
    expect(await tags.renameTag("ui", first.id, { name: "WORK" }, db())).toMatchObject({
      reason: "tag_exists",
    });
  });

  it("are assigned and deleted without losing tasks", async () => {
    const [one, two] = [value(await create("one")), value(await create("two"))];
    const item = await task({ tagIds: [two.id] });
    expect(item.version).toBe(1);

    const assigned = await tags.assignTags("ui", item.id, { tagIds: [two.id, one.id] }, db());
    expect(value(assigned)).toMatchObject({ tagIds: [one.id, two.id].sort(), version: 2 });

    value(await tags.deleteTag("ui", two.id, {}, db()));
    expect(await get(item.id)).toMatchObject({ tagIds: [one.id], version: 3 });
    expect(value(await tags.listTags("ui", db())).map((tag) => tag.name)).toEqual(["one"]);
  });
});

describe("tasks by status", () => {
  const byStatus = async (input: object = {}) =>
    value(await tasks.listTasksByStatus("ui", { projectId: null, ...input }, db()));
  const titles = (list: { title: string }[]) => list.map((item) => item.title);

  it("returns open tasks in their order and completed ones newest first", async () => {
    const [first, second, third, fourth] = [
      await task({ title: "first" }),
      await task({ title: "second" }),
      await task({ title: "third" }),
      await task({ title: "fourth" }),
    ];
    await move(fourth.id, { after: null });
    await complete(third.id);
    await complete(first.id);

    const lists = await byStatus();

    expect(titles(lists.open)).toEqual(["fourth", second.title]);
    expect(titles(lists.completed)).toEqual(["first", "third"]);
    expect(lists.completedTotal).toBe(2);
  });

  it("limits the completed tasks, but counts all of them", async () => {
    for (const title of ["a", "b", "c"]) await complete((await task({ title })).id);

    const lists = await byStatus({ completedLimit: 2 });

    expect(titles(lists.completed)).toEqual(["c", "b"]);
    expect(lists.completedTotal).toBe(3);
  });

  it("leaves out the trash, subtasks and other lists", async () => {
    const parent = await task({ title: "parent" });
    await task({ title: "subtask", parentId: parent.id });
    const other = await project();
    await task({ title: "elsewhere", projectId: other.id });
    const gone = await task({ title: "gone" });
    await complete(gone.id);
    await trash(gone.id);

    const lists = await byStatus();

    expect(titles(lists.open)).toEqual(["parent"]);
    expect(lists.completed).toEqual([]);
    expect(lists.completedTotal).toBe(0);
    expect(titles((await byStatus({ projectId: other.id })).open)).toEqual(["elsewhere"]);
  });

  it("rejects unusable input", async () => {
    for (const input of [{}, { projectId: null, completedLimit: 0 }, { projectId: "x" }]) {
      expect(await tasks.listTasksByStatus("ui", input, db())).toMatchObject({
        status: "invalid",
        reason: "invalid_input",
      });
    }
  });
});

describe("creating with an ID of the caller", () => {
  const id = "0198a000-0000-7000-8000-000000000001";
  const create = (input: object = {}) =>
    tasks.createTask("ui", { id, title: "Once", ...input }, db());

  it("creates the task once, however often it is sent", async () => {
    expect(value(await create()).id).toBe(id);
    const before = await auditCount();

    const again = await create({ title: "Edited since", notes: "not written" });

    expect(again).toMatchObject({ status: "ok", changeId: null, value: { title: "Once" } });
    expect(await auditCount()).toBe(before);
    expect(await list()).toEqual(["Once"]);
  });

  it("does not find the task, or restore it, once it is in the trash", async () => {
    value(await create());
    await trash(id);
    const before = await auditCount();

    expect(await create()).toEqual({ status: "not_found" });
    expect(await auditCount()).toBe(before);
    expect(await list()).toEqual([]);
  });

  it("creates one task when the same request runs twice at once", async () => {
    const results = await Promise.all([create(), create()]);

    expect(results.map((result) => result.status)).toEqual(["ok", "ok"]);
    expect(await list()).toEqual(["Once"]);
  });
});

describe("the trash, when there is nothing to do", () => {
  const stale = { expectedVersion: 1 };

  it("counts a task that is already there, or already out, as done", async () => {
    const { id } = await task();
    await trash(id);
    const before = await auditCount();

    expect(await tasks.trashTask("ui", id, stale, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await auditCount()).toBe(before);

    await restore(id);
    expect(await tasks.restoreTask("ui", id, stale, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    // With something to do, the version still counts.
    expect(await tasks.trashTask("ui", id, stale, db())).toMatchObject({ status: "conflict" });
  });

  it("does the same for projects", async () => {
    const { id } = await project();
    value(await projects.trashProject("ui", id, {}, db()));

    expect(await projects.trashProject("ui", id, stale, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    value(await projects.restoreProject("ui", id, {}, db()));
    expect(await projects.restoreProject("ui", id, stale, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await projects.trashProject("ui", id, stale, db())).toMatchObject({
      status: "conflict",
    });
  });
});

describe("completing and reopening with a version", () => {
  it("counts a task that is in that state already as done", async () => {
    const { id } = await task();
    value(await tasks.updateTask("ui", id, { title: "Edited", expectedVersion: 1 }, db()));
    const before = await auditCount();

    expect(await tasks.reopenTask("ui", id, { expectedVersion: 1 }, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await auditCount()).toBe(before);
    expect(await tasks.completeTask("ui", id, { expectedVersion: 1 }, db())).toMatchObject({
      status: "conflict",
    });

    await complete(id);
    expect(await tasks.completeTask("ui", id, { expectedVersion: 1 }, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await tasks.reopenTask("ui", id, { expectedVersion: 1 }, db())).toMatchObject({
      status: "conflict",
    });
  });
});

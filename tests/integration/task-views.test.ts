// What the task views added to the services: tags by name, subtasks created with
// their task, editing the project and tags in one step, and the reads with counts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { changedVersions } from "@/server/services/history";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const unknownId = "0198a000-0000-7000-8000-000000000000";
const firstId = "0198a000-0000-7000-8000-000000000001";
const secondId = "0198a000-0000-7000-8000-000000000002";

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

const create = (input: object) => tasks.createTask("ui", { title: "Task", ...input }, db());
const task = async (input: object = {}) => value(await create(input));
const project = async (name = "Project") =>
  value(await projects.createProject("ui", { name }, db()));
const update = (id: string, input: object) => tasks.updateTask("ui", id, input, db());
const tagNames = async () => value(await tags.listTags("ui", db())).map((tag) => tag.name);
const subtasks = async (parentId: string) =>
  value(await tasks.listTasks("ui", { parentId }, db()));
const count = async (table: "tasks" | "tags" | "audit_log") =>
  Number((await database.pool.query(`select count(*) from ${table}`)).rows[0].count);

describe("tags by name", () => {
  it("creates missing tags with the task and reuses existing ones in any case", async () => {
    const existing = value(await tags.createTag("ui", { name: "Home" }, db()));

    const created = await task({ tagNames: ["HOME", " Garten ", "garten"] });

    expect(await tagNames()).toEqual(["Garten", "Home"]);
    expect(created.tagIds).toHaveLength(2);
    expect(created.tagIds).toContain(existing.id);
    expect(created.version).toBe(1);
  });

  it("are part of the same change as an edit", async () => {
    const created = await task();

    const result = await update(created.id, { title: "New", tagNames: ["A"] });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.value.tagIds).toHaveLength(1);
    const rows = await database.pool.query(
      "select entity_type from audit_log where change_id = $1 order by entity_type",
      [result.changeId],
    );
    expect(rows.rows.map((row) => row.entity_type)).toEqual(["tag", "task"]);
  });

  it("replace the tags together with tag IDs", async () => {
    const kept = value(await tags.createTag("ui", { name: "Kept" }, db()));
    const created = await task({ tagNames: ["Gone"] });

    const result = value(await update(created.id, { tagIds: [kept.id], tagNames: ["Added"] }));
    expect(result.tagIds).toHaveLength(2);

    expect(value(await update(created.id, { tagIds: [] })).tagIds).toEqual([]);
  });

  it("write nothing when a tag ID does not exist", async () => {
    const created = await task();
    const audit = await count("audit_log");

    const result = await update(created.id, { tagIds: [unknownId], tagNames: ["New"] });

    expect(result).toMatchObject({ status: "invalid", reason: "tag_not_found" });
    expect(await count("tags")).toBe(0);
    expect(await count("audit_log")).toBe(audit);
  });

  it("are counted with the tasks outside the trash", async () => {
    const first = await task({ tagNames: ["A", "B"] });
    await task({ tagNames: ["a"] });
    await tasks.trashTask("ui", first.id, {}, db());

    const counts = value(await tags.listTagsWithCounts("ui", db()));

    expect(counts.map((tag) => [tag.name, tag.taskCount])).toEqual([
      ["A", 1],
      ["B", 0],
    ]);
  });
});

describe("subtasks created with their task", () => {
  const input = {
    id: firstId,
    title: "Parent",
    subtasks: [{ id: secondId, title: "One" }, { title: "Two" }],
  };

  it("keep their order and are in the project of the parent", async () => {
    const { id } = await project();

    const parent = await task({ ...input, projectId: id });

    const found = await subtasks(parent.id);
    expect(found.map((item) => [item.title, item.projectId])).toEqual([
      ["One", id],
      ["Two", id],
    ]);
  });

  it("are not created twice by the same request", async () => {
    await task(input);
    const again = await create(input);

    expect(again).toMatchObject({ status: "ok", changeId: null });
    expect(await count("tasks")).toBe(3);
  });

  it("are refused below a subtask", async () => {
    const parent = await task();

    const result = await create({ parentId: parent.id, subtasks: [{ title: "Deeper" }] });

    expect(result).toMatchObject({ status: "invalid", reason: "parent_is_subtask" });
    expect(await count("tasks")).toBe(1);
  });
});

describe("changing the project by editing", () => {
  it("moves the task to the end of the project with its subtasks", async () => {
    const { id } = await project();
    const there = await task({ projectId: id, title: "There" });
    const moved = await task({ subtasks: [{ title: "Sub" }] });

    const result = value(await update(moved.id, { projectId: id, title: "Moved" }));

    expect(result).toMatchObject({ projectId: id, title: "Moved" });
    expect(Number(result.position)).toBeGreaterThan(Number(there.position));
    expect((await subtasks(moved.id))[0]).toMatchObject({ projectId: id });
    const back = value(await update(moved.id, { projectId: null }));
    expect(back.projectId).toBeNull();
    expect((await subtasks(moved.id))[0]).toMatchObject({ projectId: null });
  });

  it("is refused for a subtask and for a project in the trash", async () => {
    const { id } = await project();
    const parent = await task({ subtasks: [{ title: "Sub" }] });
    const [sub] = await subtasks(parent.id);
    await projects.trashProject("ui", id, {}, db());

    expect(await update(sub!.id, { projectId: id })).toMatchObject({
      reason: "project_differs_from_parent",
    });
    expect(await update(parent.id, { projectId: id, title: "No" })).toMatchObject({
      reason: "project_not_found",
    });
  });
});

describe("the versions of a change", () => {
  it("include items that changed along the way", async () => {
    const parent = await task({ subtasks: [{ title: "Sub" }] });
    await tasks.completeTask("ui", parent.id, {}, db());
    const [sub] = await subtasks(parent.id);
    const before = value(await tasks.getTask("ui", parent.id, db())).version;

    const result = await tasks.reopenTask("ui", sub!.id, {}, db());

    if (result.status !== "ok") throw new Error(result.status);
    const versions = value(await changedVersions("ui", result.changeId!, db()));
    expect(versions).toContainEqual({ id: parent.id, from: before, to: before + 1 });
    expect(versions).toContainEqual({ id: sub!.id, from: sub!.version, to: sub!.version + 1 });
  });
});

describe("the reads of the task views", () => {
  it("list the subtasks of the listed tasks, without the trash", async () => {
    const parent = await task({ subtasks: [{ title: "One" }, { title: "Gone" }] });
    await task({ title: "Other" });
    const [, gone] = await subtasks(parent.id);
    await tasks.trashTask("ui", gone!.id, {}, db());

    const lists = value(await tasks.listTasksByStatus("ui", { projectId: null }, db()));

    expect(lists.open.map((item) => item.title)).toEqual(["Task", "Other"]);
    expect(lists.subtasks.map((item) => item.title)).toEqual(["One"]);
  });

  it("count the open tasks of the Inbox and of each project", async () => {
    const { id } = await project("Full");
    const empty = await project("Empty");
    await projects.archiveProject("ui", empty.id, {}, db());
    await task({ projectId: id, subtasks: [{ title: "Sub" }] });
    const done = await task({ projectId: id });
    await tasks.completeTask("ui", done.id, {}, db());
    await task({ subtasks: [{ title: "Sub" }] });

    const found = value(await projects.listProjectsWithCounts("ui", db()));

    expect(found.map((item) => [item.name, item.openCount, item.taskCount])).toEqual([
      ["Full", 1, 3],
      ["Empty", 0, 0],
    ]);
    expect(value(await tasks.countInbox("ui", db()))).toBe(1);
  });
});

describe("IDs of subtasks that cannot be used", () => {
  it.each([
    ["names a task", false],
    ["names a task in the trash", true],
  ])("are refused if one %s, and nothing is written", async (_how, trashed) => {
    const taken = await task();
    if (trashed) value(await tasks.trashTask("ui", taken.id, {}, db()));
    const audit = await count("audit_log");

    const result = await create({
      tagNames: ["New"],
      subtasks: [{ title: "Fine" }, { id: taken.id, title: "Taken" }],
    });

    expect(result).toEqual({ status: "invalid", reason: "subtask_id_taken" });
    expect(await count("tasks")).toBe(1);
    expect(await count("tags")).toBe(0);
    expect(await count("audit_log")).toBe(audit);
  });

  it.each([
    ["is there twice", [firstId, firstId.toUpperCase()]],
    ["is the one of the task", [secondId]],
  ])("are refused if one %s, and nothing is written", async (_how, ids) => {
    const result = await create({
      id: secondId,
      tagNames: ["New"],
      subtasks: ids.map((id) => ({ id, title: "Twice" })),
    });

    expect(result).toEqual({ status: "invalid", reason: "subtask_id_taken" });
    expect(await count("tasks")).toBe(0);
    expect(await count("tags")).toBe(0);
    expect(await count("audit_log")).toBe(0);
  });
});

describe("a refused change", () => {
  /** 30 tags that exist and 21 new names: each list is short enough alone. */
  async function tooMany() {
    const tagIds: string[] = [];
    for (let i = 0; i < 30; i++) {
      tagIds.push(value(await tags.createTag("ui", { name: `Old ${i}` }, db())).id);
    }
    return { tagIds, tagNames: Array.from({ length: 21 }, (_, i) => `New ${i}`) };
  }

  it("creates no task with more than 50 tags from IDs and names together", async () => {
    const input = await tooMany();
    const audit = await count("audit_log");

    const result = await create(input);

    expect(result).toMatchObject({ status: "invalid", reason: "invalid_input" });
    expect(await count("tasks")).toBe(0);
    expect(await count("tags")).toBe(30);
    expect(await count("audit_log")).toBe(audit);
  });

  it("gives no task more than 50 tags from IDs and names together", async () => {
    const created = await task();
    const input = await tooMany();
    const audit = await count("audit_log");

    const result = await update(created.id, { title: "New", ...input });

    expect(result).toMatchObject({ status: "invalid", reason: "invalid_input" });
    expect(value(await tasks.getTask("ui", created.id, db())).title).toBe("Task");
    expect(await count("tags")).toBe(30);
    expect(await count("audit_log")).toBe(audit);
  });

  it("leaves the title unchanged when the project does not exist", async () => {
    const created = await task();
    const audit = await count("audit_log");

    const result = await update(created.id, { title: "New", projectId: unknownId });

    expect(result).toMatchObject({ status: "invalid", reason: "project_not_found" });
    expect(value(await tasks.getTask("ui", created.id, db()))).toMatchObject({
      title: "Task",
      version: created.version,
    });
    expect(await count("audit_log")).toBe(audit);
  });
});

describe("creating a project with an ID of the caller", () => {
  it("creates it once", async () => {
    const input = { id: firstId, name: "Once" };
    const first = await projects.createProject("ui", input, db());
    const second = await projects.createProject("ui", input, db());

    expect(first.status).toBe("ok");
    expect(second).toMatchObject({ status: "ok", changeId: null });
    expect(value(await projects.listProjects("ui", {}, db()))).toHaveLength(1);
  });

  it("does not restore one from the trash", async () => {
    await projects.createProject("ui", { id: firstId, name: "Once" }, db());
    await projects.trashProject("ui", firstId, {}, db());

    const again = await projects.createProject("ui", { id: firstId, name: "Once" }, db());

    expect(again.status).toBe("not_found");
  });
});

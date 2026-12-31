// The read of the list of all tasks.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;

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
const list = async (filter: object = {}) => value(await tasks.listAllTasks(ui, filter, db()));
const titles = (items: { title: string }[]) => items.map(({ title }) => title);

describe("listAllTasks", () => {
  it("lists the Inbox and all projects, but no archived project and no trash", async () => {
    const garden = await project("Garden");
    const cellar = await project("Cellar");
    const gone = await project("Gone");
    await task("Inbox");
    await task("Garden", { projectId: garden.id });
    await task("Cellar", { projectId: cellar.id });
    await task("Gone", { projectId: gone.id });
    const trashed = await task("Trashed");
    value(await tasks.trashTask(ui, trashed.id, {}, db()));
    value(await projects.archiveProject(ui, cellar.id, {}, db()));
    value(await projects.trashProject(ui, gone.id, {}, db()));

    const result = await list();

    expect(titles(result.open).sort()).toEqual(["Garden", "Inbox"]);
    expect(result.more).toBe(false);
  });

  it("orders by due date, time, priority and creation", async () => {
    await task("someday");
    await task("later", { dueDate: "2999-01-02" });
    await task("day", { dueDate: "2999-01-01" });
    await task("important", { dueDate: "2999-01-01", priority: "high" });
    await task("timed", { dueDate: "2999-01-01", dueTime: "09:00" });
    await task("someday too");

    expect(titles((await list()).open)).toEqual([
      "timed",
      "important",
      "day",
      "later",
      "someday",
      "someday too",
    ]);
  });

  it("brings the subtasks, without trashed ones, and the newest completed tasks", async () => {
    const parent = await task("Parent");
    await task("Child", { parentId: parent.id });
    const removed = await task("Removed", { parentId: parent.id });
    value(await tasks.trashTask(ui, removed.id, {}, db()));
    for (const title of ["first", "second"]) {
      value(await tasks.completeTask(ui, (await task(title)).id, {}, db()));
    }

    const result = await list({ completedLimit: 1 });

    expect(titles(result.open)).toEqual(["Parent"]);
    expect(titles(result.subtasks)).toEqual(["Child"]);
    expect(titles(result.completed)).toEqual(["second"]);
    expect(result.completedTotal).toBe(2);
  });

  it("says when there are more open tasks than the limit", async () => {
    await task("b", { dueDate: "2999-01-02" });
    await task("a", { dueDate: "2999-01-01" });
    await task("c");

    const cut = await list({ openLimit: 2 });
    expect([titles(cut.open), cut.more]).toEqual([["a", "b"], true]);
    expect((await list({ openLimit: 3 })).more).toBe(false);
    expect((await tasks.listAllTasks(ui, { openLimit: 501 }, db())).status).toBe("invalid");
  });
});

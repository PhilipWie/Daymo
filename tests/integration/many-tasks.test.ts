// A query takes at most 65,535 parameters, so lists and changes of many items
// must pass their IDs as one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

const count = 70_000;

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});

describe(`a project with ${count} tasks`, () => {
  it("is listed, trashed and restored", async () => {
    const home = value(await projects.createProject(ui, { name: "Home" }, db()));
    await database.pool.query(
      `insert into tasks (title, position, project_id)
       select 'Task ' || n, n, $1 from generate_series(1, $2::int) as n`,
      [home.id, count],
    );
    const list = async () => value(await tasks.listTasks(ui, { projectId: home.id }, db()));
    expect(await list()).toHaveLength(count);

    value(await projects.trashProject(ui, home.id, {}, db()));
    expect(await list()).toHaveLength(0);
    value(await projects.restoreProject(ui, home.id, {}, db()));

    expect(await list()).toHaveLength(count);
    const { rows } = await database.pool.query("select count(*)::int as count from audit_log");
    expect(rows[0].count).toBe(2 * (count + 1) + 1);
  }, 120_000);
});

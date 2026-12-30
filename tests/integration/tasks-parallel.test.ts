// Actions that run at the same time, on the same task, parent or project.
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "@/server/db/client";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const query = async (text: string) => (await database.pool.query(text)).rows;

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

const rounds = Array.from({ length: 10 });
const statuses = (results: { status: string }[]) => results.map((result) => result.status).sort();

/** What must hold after any combination of actions. */
async function expectConsistent() {
  expect(
    await query(`
      select c.id from tasks c join tasks p on p.id = c.parent_id
      left join projects j on j.id = c.project_id
      where p.parent_id is not null
         or c.project_id is distinct from p.project_id
         or (c.deleted_at is null and p.deleted_at is not null)
         or (c.deleted_at is null and c.status = 'open' and p.status = 'completed')
         or (c.deleted_at is null and j.deleted_at is not null)`),
  ).toEqual([]);
}

describe("parallel actions", () => {
  it("lets one of two updates of the same version win", async () => {
    const item = await task();

    const results = await Promise.all(
      ["a", "b"].map((title) =>
        tasks.updateTask("ui", item.id, { title, expectedVersion: 1 }, db()),
      ),
    );

    expect(statuses(results)).toEqual(["conflict", "ok"]);
  });

  it("gives new tasks of one list different positions", async () => {
    await Promise.all(rounds.map(() => task()));

    expect(await query("select count(distinct position)::int as count from tasks")).toEqual([
      { count: rounds.length },
    ]);
  });

  it("keeps a parent consistent while it is completed, filled and trashed", async () => {
    for (const [round] of rounds.entries()) {
      const parent = await task();
      const child = await task({ parentId: parent.id });
      const other = await task();

      await Promise.all([
        tasks.completeTask("ui", parent.id, {}, db()),
        tasks.createTask("ui", { title: "new", parentId: parent.id }, db()),
        tasks.reopenTask("ui", child.id, {}, db()),
        tasks.moveTask("ui", other.id, { parentId: parent.id }, db()),
        round % 2 ? tasks.trashTask("ui", parent.id, {}, db()) : undefined,
      ]);

      await expectConsistent();
    }
  });

  it("does not let two moves build two levels", async () => {
    for (let round = 0; round < rounds.length; round++) {
      const [a, b, c] = [await task(), await task(), await task()];

      const results = await Promise.all([
        tasks.moveTask("ui", a.id, { parentId: b.id }, db()),
        tasks.moveTask("ui", b.id, { parentId: c.id }, db()),
      ]);

      expect(statuses(results)).toEqual(["invalid", "ok"]);
      await expectConsistent();
    }
  });

  it("keeps a project consistent while it is trashed and filled", async () => {
    for (let round = 0; round < rounds.length; round++) {
      const home = value(await projects.createProject("ui", { name: "Home" }, db()));
      const parent = await task({ projectId: home.id });
      const loose = await task();

      await Promise.all([
        tasks.createTask("ui", { title: "new", projectId: home.id }, db()),
        projects.trashProject("ui", home.id, {}, db()),
        tasks.createTask("ui", { title: "sub", parentId: parent.id }, db()),
        tasks.moveTask("ui", loose.id, { projectId: home.id }, db()),
      ]);

      await expectConsistent();
    }
  });

  it("keeps tasks and projects consistent while both are restored", async () => {
    for (let round = 0; round < rounds.length; round++) {
      const home = value(await projects.createProject("ui", { name: "Home" }, db()));
      const parent = await task({ projectId: home.id });
      const child = await task({ parentId: parent.id });
      const earlier = await task({ projectId: home.id });
      value(await tasks.trashTask("ui", earlier.id, {}, db()));
      value(await projects.trashProject("ui", home.id, {}, db()));

      const results = await Promise.all([
        tasks.restoreTask("ui", child.id, {}, db()),
        projects.restoreProject("ui", home.id, {}, db()),
        tasks.restoreTask("ui", earlier.id, {}, db()),
        tasks.restoreTask("ui", parent.id, {}, db()),
      ]);

      expect(statuses(results)).toEqual(["ok", "ok", "ok", "ok"]);
      expect(await query("select 1 from tasks where deleted_at is not null")).toEqual([]);
      await expectConsistent();
    }
  });

  it("creates a tag name once", async () => {
    const results = await Promise.all(
      ["demo", "Demo", "DEMO"].map((name) => tags.createTag("ui", { name }, db())),
    );

    expect(statuses(results)).toEqual(["invalid", "invalid", "ok"]);
  });
});

// Actions that started first, but had their turn second.
describe("the times of overlapping actions", () => {
  /** A database whose transaction starts at once and works only when released. */
  function held() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let begun = () => {};
    const started = new Promise<void>((resolve) => (begun = resolve));
    const slow = {
      transaction: (run: (tx: unknown) => Promise<unknown>) =>
        database.db.transaction(async (tx) => {
          begun();
          await gate;
          return run(tx);
        }),
    } as unknown as Database;
    return { slow, started, release };
  }

  it("follow the order of the turns", async () => {
    const item = await task();
    const other = await task();
    const first = held();
    const second = held();
    const third = held();
    const completing = tasks.completeTask("ui", item.id, {}, first.slow);
    const trashing = tasks.trashTask("ui", other.id, {}, second.slow);
    const creating = tasks.createTask("ui", { title: "late" }, third.slow);
    await Promise.all([first.started, second.started, third.started]);

    const renamed = value(await tasks.updateTask("ui", item.id, { title: "a" }, db()));
    const edited = value(await tasks.updateTask("ui", other.id, { title: "b" }, db()));
    first.release();
    const completed = value(await completing);
    second.release();
    const trashed = value(await trashing);
    third.release();
    const created = value(await creating);

    const atLeast = (later: Date | null, earlier: Date) =>
      expect(later!.getTime()).toBeGreaterThanOrEqual(earlier.getTime());
    atLeast(completed.completedAt, renamed.updatedAt);
    atLeast(completed.updatedAt, renamed.updatedAt);
    atLeast(trashed.deletedAt, edited.updatedAt);
    atLeast(trashed.updatedAt, edited.updatedAt);
    atLeast(created.createdAt, trashed.deletedAt!);
    const backwards = await query(`
      select 1 from (
        select created_at, lag(created_at) over (order by seq) as previous from audit_log
      ) as history
      where created_at < previous`);
    expect(backwards).toEqual([]);
    expect(await query("select action from audit_log order by seq desc limit 3")).toEqual([
      { action: "create" },
      { action: "trash" },
      { action: "complete" },
    ]);
  });
});

// Without the services and their lock.
describe("the database on its own", () => {
  const insert = async (client: Client, parentId: string | null = null) =>
    (
      await client.query<{ id: string }>(
        "insert into tasks (title, position, parent_id) values ('t', 1, $1) returning id",
        [parentId],
      )
    ).rows[0]!.id;
  const violation = { constraint: "tasks_parent_fk" };

  async function withTwoClients(run: (one: Client, two: Client) => Promise<void>) {
    const connectionString = database.pool.options.connectionString;
    const clients = [new Client({ connectionString }), new Client({ connectionString })] as const;
    await Promise.all(clients.map((client) => client.connect()));
    try {
      await run(...clients);
    } finally {
      await Promise.all(clients.map((client) => client.end()));
    }
  }

  const waiting = () =>
    expect
      .poll(async () => (await query("select 1 from pg_locks where not granted")).length)
      .toBeGreaterThan(0);

  it("rejects a second level", async () => {
    await withTwoClients(async (client) => {
      const parent = await insert(client);
      const child = await insert(client, parent);

      await expect(insert(client, child)).rejects.toMatchObject(violation);
      const other = await insert(client);
      await expect(
        client.query("update tasks set parent_id = $1 where id = $2", [other, parent]),
      ).rejects.toMatchObject(violation);
      await expect(
        client.query("update tasks set parent_id = id where id = $1", [other]),
      ).rejects.toMatchObject(violation);
    });
  });

  it.each(["child first", "parent first"])(
    "rejects a second level built by parallel writes, %s",
    async (order) => {
      await withTwoClients(async (one, two) => {
        const [top, middle] = [await insert(one), await insert(one)];
        const nest = (client: Client) =>
          client.query("update tasks set parent_id = $1 where id = $2", [top, middle]);
        const addChild = (client: Client) => insert(client, middle);
        const [first, second] = order === "child first" ? [addChild, nest] : [nest, addChild];

        await one.query("begin");
        await two.query("begin");
        await first(one);
        const blocked = expect(second(two)).rejects.toMatchObject(violation);
        await waiting();
        await one.query("commit");
        await blocked;
        await two.query("rollback");
      });
      await expectConsistent();
    },
  );
});

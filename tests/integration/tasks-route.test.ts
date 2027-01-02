// The route of the task views, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { openServiceDatabase } from "./support/services";
import { userId } from "./support/authors";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => ({ userId }),
  requireSession: async () => ({ userId }),
}));
vi.mock("@/server/services/user-settings", () => ({
  readTimeZone: async () => "Europe/Berlin",
}));

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
beforeAll(async () => {
  database = await openServiceDatabase();
  app.database = database.db;
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

/** What the route answers to one operation. */
async function send(type: string, { id, input }: { id?: string; input?: object } = {}) {
  const { POST } = await import("@/app/api/tasks/route");
  const origin = "http://daymo.test";
  const response = await POST(
    new Request(`${origin}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, Host: "daymo.test" },
      body: JSON.stringify({ type, id, input }),
    }),
  );
  const { result } = await response.json();
  expect(result).toMatchObject({ status: "ok", changed: true });
  expect(result.versions).toBeInstanceOf(Array);
  return result.item as Record<string, unknown> & { id: string; version: number };
}

const rows = async (text: string) => (await database.pool.query(text)).rows;
const taskRow = async (id: string) =>
  (await rows(`select title, status, project_id, due_date::text as due_date,
     deleted_at is not null as trashed from tasks where id = '${id}'`))[0];
const projectRows = () =>
  rows(`select name, archived_at is not null as archived, deleted_at is not null as trashed
        from projects order by position, id`);
const tagNames = async () => (await rows("select name from tags order by name")).map((t) => t.name);

describe("/api/tasks", () => {
  it("answers a change with the list of all tasks, when it is asked for", async () => {
    const { POST } = await import("@/app/api/tasks/route");
    const origin = "http://daymo.test";
    const response = await POST(
      new Request(`${origin}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Host: "daymo.test" },
        body: JSON.stringify({ type: "create", input: { title: "A" }, lists: ["all", "inbox"] }),
      }),
    );

    const reply = await response.json();

    expect(Object.keys(reply.snapshot.lists).sort()).toEqual(["all", "inbox"]);
    expect(reply.snapshot.lists.all).toMatchObject({ open: [{ title: "A" }], more: false });
  });

  it("answers a conflict with the date that the lists show of a series", async () => {
    const series = await send("create", {
      input: { title: "A", dueDate: "2020-01-06", recurrenceRule: "FREQ=WEEKLY" },
    });
    // The last missed Monday, not the first one.
    expect(series.dueDate! > "2020-01-06").toBe(true);

    const { POST } = await import("@/app/api/tasks/route");
    const origin = "http://daymo.test";
    const response = await POST(
      new Request(`${origin}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Host: "daymo.test" },
        body: JSON.stringify({
          type: "update",
          id: series.id,
          input: { title: "B", expectedVersion: series.version + 1 },
        }),
      }),
    );

    const { result } = await response.json();
    expect(result).toMatchObject({ status: "conflict", current: { dueDate: series.dueDate } });
  });

  it("sends each operation on a task to its service", async () => {
    const home = await send("project-create", { input: { name: "Home" } });
    const task = await send("create", { input: { title: "A", dueDate: "2027-03-01" } });
    const { id } = task;

    await send("update", { id, input: { title: "B" } });
    expect(await taskRow(id)).toMatchObject({ title: "B", status: "open" });

    await send("move", { id, input: { projectId: home.id } });
    expect(await taskRow(id)).toMatchObject({ project_id: home.id, due_date: "2027-03-01" });

    await send("complete", { id });
    expect(await taskRow(id)).toMatchObject({ status: "completed", trashed: false });

    await send("reopen", { id });
    expect(await taskRow(id)).toMatchObject({ status: "open" });

    const [{ version }] = await rows(`select version from tasks where id = '${id}'`);
    await send("update", { id, input: { dueDate: "2027-03-05", expectedVersion: version } });
    expect(await taskRow(id)).toMatchObject({ due_date: "2027-03-05", status: "open" });

    await send("trash", { id });
    expect(await taskRow(id)).toMatchObject({ trashed: true, status: "open" });
  });

  it("sends each operation on a project to its service", async () => {
    const { id } = await send("project-create", { input: { name: "First" } });
    await send("project-create", { input: { name: "Second" } });

    await send("project-update", { id, input: { name: "Renamed" } });
    expect((await projectRows()).map((p) => p.name)).toEqual(["Renamed", "Second"]);

    const [second] = await rows("select id from projects where name = 'Second'");
    await send("project-move", { id, input: { after: second.id } });
    expect((await projectRows()).map((p) => p.name)).toEqual(["Second", "Renamed"]);

    await send("project-archive", { id });
    expect((await projectRows())[1]).toMatchObject({ archived: true, trashed: false });

    await send("project-unarchive", { id });
    expect((await projectRows())[1]).toMatchObject({ archived: false, trashed: false });

    await send("project-trash", { id });
    expect(await projectRows()).toMatchObject([
      { name: "Second", trashed: false },
      { name: "Renamed", trashed: true },
    ]);
  });

  it("sends each operation on a tag to its service", async () => {
    const { id } = await send("tag-create", { input: { name: "garden" } });
    await send("tag-create", { input: { name: "kitchen" } });
    expect(await tagNames()).toEqual(["garden", "kitchen"]);

    await send("tag-rename", { id, input: { name: "balcony" } });
    expect(await tagNames()).toEqual(["balcony", "kitchen"]);

    await send("tag-delete", { id });
    expect(await tagNames()).toEqual(["kitchen"]);
  });
});

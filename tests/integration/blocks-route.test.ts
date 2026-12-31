// The route of time blocks, against a real database.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as blocks from "@/server/services/time-blocks";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? { userId } : null),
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
  app.loggedIn = true;
});

const origin = "http://daymo.test";

async function post(body: unknown, from = origin) {
  const { POST } = await import("@/app/api/blocks/route");
  return POST(
    new Request(`${origin}/api/blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: from, Host: "daymo.test" },
      body: JSON.stringify(body),
    }),
  );
}
const result = async (body: unknown) => (await (await post(body)).json()).result;

async function get(query: string) {
  const { GET } = await import("@/app/api/blocks/route");
  return GET(new Request(`${origin}/api/blocks${query}`));
}

const task = async () => value(await tasks.createTask(ui, { title: "Write" }, database.db));
const create = (taskId: string, id: string = randomUUID(), more: object = {}) => ({
  type: "create",
  input: { id, taskId, start: "2027-05-03T09:00", minutes: 30, ...more },
});
const stored = async () =>
  value(await blocks.listBlocks(ui, { from: "2027-05-01", to: "2027-05-09" }, database.db));

describe("/api/blocks", () => {
  it("creates a block once, with the views that were asked for", async () => {
    const { id } = await task();
    const body = {
      ...create(id),
      range: { from: "2027-05-03", to: "2027-05-09" },
      lists: ["inbox"],
    };
    const reply = await (await post(body)).json();

    expect(reply.result).toMatchObject({ status: "ok", changed: true, changeId: expect.any(String) });
    expect(reply.calendar.blocks).toMatchObject([{ taskId: id, title: "Write" }]);
    expect(reply.tasks.lists.inbox.open[0].planned).toMatchObject({ version: 1, more: 0 });
    expect(await result(body)).toMatchObject({ status: "ok", changed: false, changeId: null });
    expect(await stored()).toHaveLength(1);
  });

  it("creates a task with its block, and checks who asks and what", async () => {
    const [taskId, blockId] = [randomUUID(), randomUUID()];
    const input = {
      task: { id: taskId, title: "New", notes: "", projectId: null },
      block: { id: blockId, start: "2027-05-03T09:00", minutes: 30 },
    };
    const body = {
      type: "createWithTask",
      input,
      range: { from: "2027-05-03", to: "2027-05-09" },
      lists: ["inbox"],
    };
    app.loggedIn = false;
    expect((await post(body)).status).toBe(401);
    app.loggedIn = true;
    expect((await post(body, "http://other.test")).status).toBe(403);
    for (const wrong of [
      { ...body, more: 1 },
      { ...body, input: { ...input, more: 1 } },
      { ...body, input: { ...input, task: { title: "New" } } },
      { ...body, input: { ...input, block: { start: "2027-05-03T09:00", minutes: 30 } } },
    ]) {
      expect((await post(wrong)).status).toBe(400);
    }
    expect(await result({ ...body, input: { ...input, task: { ...input.task, more: 1 } } })).toMatchObject({
      status: "invalid",
    });
    expect(await stored()).toEqual([]);

    const reply = await (await post(body)).json();
    expect(reply.result).toMatchObject({ status: "ok", changed: true, item: { id: blockId } });
    expect(reply.calendar.blocks).toMatchObject([{ id: blockId, title: "New" }]);
    expect(reply.tasks.lists.inbox.open).toMatchObject([{ id: taskId, planned: { blockId } }]);
    expect(await result(body)).toMatchObject({ status: "ok", changed: false, changeId: null });
  });

  it("gives the task of a block with its list and planned time", async () => {
    const { id } = await task();
    await post(create(id, randomUUID(), { start: "2099-05-03T09:00" }));
    const reply = await (await get(`?taskId=${id}`)).json();

    expect(reply.task).toMatchObject({ id, planned: { more: 0 } });
    expect(reply.snapshot.lists.inbox.open).toMatchObject([{ id, planned: { more: 0 } }]);
  });

  it("changes and removes a block at the expected version", async () => {
    const { id } = await task();
    const { item } = await result(create(id));
    const update = { type: "update", id: item.id, input: { expectedVersion: 1, minutes: 60 } };

    expect(await result(update)).toMatchObject({
      status: "ok",
      item: { version: 2, endsAt: "2027-05-03T08:00:00.000Z" },
    });
    expect(await result(update)).toMatchObject({ status: "conflict", current: { version: 2 } });
    const remove = { type: "remove", id: item.id, input: { expectedVersion: 2 } };
    expect(await result(remove)).toMatchObject({ status: "ok" });
    expect(await result(remove)).toEqual({ status: "not_found" });
  });

  it("says why it refuses the input", async () => {
    const { id } = await task();
    expect(await result(create(id, randomUUID(), { minutes: 0 }))).toMatchObject({
      status: "invalid",
      fields: ["minutes"],
    });
    expect(await result(create(randomUUID()))).toMatchObject({
      status: "invalid",
      reason: "task_not_found",
    });
    expect(await result(create(id, randomUUID(), { surplus: 1 }))).toMatchObject({ status: "invalid" });
  });

  it("refuses a request without a session or from another origin", async () => {
    const { id } = await task();
    expect((await post(create(id), "http://other.test")).status).toBe(403);
    app.loggedIn = false;
    expect((await post(create(id))).status).toBe(401);
    expect((await get(`?taskId=${id}`)).status).toBe(401);
    app.loggedIn = true;
    expect(await stored()).toEqual([]);
  });

  it.each([
    { type: "update", id: randomUUID(), input: { minutes: 5 } },
    { type: "remove", id: randomUUID(), input: {} },
    { type: "create", input: { minutes: 5 } },
    { type: "remove", id: randomUUID(), input: { expectedVersion: 1 }, surplus: true },
    { type: "trash", id: randomUUID(), input: { expectedVersion: 1 } },
  ])("refuses $type without what it needs or with more", async (body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("gives the task of a block with its subtasks", async () => {
    const { id } = await task();
    value(await tasks.createTask(ui, { title: "Step", parentId: id }, database.db));
    expect(await (await get(`?taskId=${id}`)).json()).toMatchObject({
      task: { id, title: "Write", subtasks: [{ title: "Step" }] },
    });
    expect(await (await get(`?taskId=${randomUUID()}`)).json()).toEqual({ status: "not_found" });
    expect((await get("?taskId=1")).status).toBe(400);
  });
});

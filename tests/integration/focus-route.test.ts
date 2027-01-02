// The route of the focus timer, against a real database.
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { openServiceDatabase } from "./support/services";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, userId: "", loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? { userId: app.userId } : null),
  requireSession: async () => ({}),
}));

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
beforeAll(async () => {
  database = await openServiceDatabase();
  app.database = database.db;
  const user = await database.pool.query<{ id: string }>(
    "insert into users (username, password_hash) values ('demo', 'x') returning id",
  );
  app.userId = user.rows[0]!.id;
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
  const { POST } = await import("@/app/api/focus/route");
  return POST(
    new Request(`${origin}/api/focus`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: from, Host: "daymo.test" },
      body: JSON.stringify(body),
    }),
  );
}
const reply = async (body: unknown) => (await post(body)).json();

async function get(query = "") {
  const { GET } = await import("@/app/api/focus/route");
  return GET(new Request(`${origin}/api/focus${query}`));
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format();
const start = (id: string = randomUUID()) => ({ type: "start", input: { id, kind: "focus" } });

describe("/api/focus", () => {
  it("starts once and answers with the new state", async () => {
    const id = randomUUID();
    const first = await reply({ ...start(id), date: today() });
    expect(first.result).toMatchObject({ status: "ok", changed: true, item: { id, version: 1 } });
    expect(first.state).toMatchObject({ session: { id }, suggested: "focus", rounds: 0 });
    expect(first.day).toMatchObject([{ id }]);
    expect((await reply(start(id))).result).toMatchObject({ status: "ok", changed: false });
    expect((await reply(start())).result).toMatchObject({
      status: "already_active",
      current: { id },
    });
  });

  it("pauses, resumes, finishes and removes at the expected version", async () => {
    const id = randomUUID();
    await post(start(id));
    const step = async (type: string, expectedVersion: number) =>
      (await reply({ type, id, input: { expectedVersion } })).result;

    expect(await step("pause", 1)).toMatchObject({ item: { status: "paused", version: 2 } });
    expect(await step("resume", 1)).toMatchObject({ status: "conflict", current: { version: 2 } });
    expect(await step("resume", 2)).toMatchObject({ item: { status: "running" } });
    expect(await step("finish", 3)).toMatchObject({
      item: { status: "completed" },
      versions: [{ id, from: 3, to: 4 }],
    });
    expect(await step("cancel", 4)).toMatchObject({ status: "invalid", reason: "session_over" });
    expect(await step("remove", 4)).toMatchObject({ status: "ok", changeId: expect.any(String) });
    expect(await step("remove", 4)).toEqual({ status: "not_found" });
  });

  it("gives the state and a day", async () => {
    const response = await get(`?date=${today()}`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ state: { session: null }, day: [] });
    expect((await (await get()).json()).day).toBeUndefined();
    expect((await get("?date=1")).status).toBe(400);
    expect((await get(`?date=${today()}&date=${today()}`)).status).toBe(400);
  });

  it("gives the numbers of a period", async () => {
    const id = randomUUID();
    await post(start(id));
    await post({ type: "finish", id, input: { expectedVersion: 1 } });
    const { stats } = await (await get("?period=this_week")).json();
    expect(stats).toMatchObject({ period: "this_week", sessions: 1, list: [{ id }] });
    expect(stats.days).toHaveLength(7);
    expect((await (await get()).json()).stats).toBeUndefined();
    for (const query of ["period=", "period=year", "period=this_week&period=last_week"]) {
      expect((await get(`?${query}`)).status).toBe(400);
    }
    app.loggedIn = false;
    expect((await get("?period=this_week")).status).toBe(401);
  });

  it("changes the lengths", async () => {
    const input = { focusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30 };
    const changed = await reply({ type: "lengths", input });
    expect(changed).toMatchObject({ result: { status: "ok" }, state: { lengths: input } });
    expect((await reply({ type: "lengths", input: { ...input, surplus: 1 } })).result).toMatchObject({
      status: "invalid",
    });
  });

  it("refuses a request without a session or from another origin", async () => {
    expect((await post(start(), "http://other.test")).status).toBe(403);
    app.loggedIn = false;
    expect((await post(start())).status).toBe(401);
    expect((await get()).status).toBe(401);
    expect((await database.pool.query("select 1 from focus_sessions")).rowCount).toBe(0);
  });

  it.each([
    { type: "start", input: { kind: "focus" } },
    { type: "pause", id: randomUUID(), input: {} },
    { type: "finish", input: { expectedVersion: 1 } },
    { type: "remove", id: randomUUID(), input: { expectedVersion: 1, surplus: 1 } },
    { type: "cancel", id: randomUUID(), input: { expectedVersion: 1 }, surplus: true },
    { type: "trash", id: randomUUID(), input: { expectedVersion: 1 } },
  ])("refuses $type without what it needs or with more", async (body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("refuses an unknown field of a new session", async () => {
    const body = { type: "start", input: { id: randomUUID(), kind: "focus", surplus: 1 } };
    expect((await reply(body)).result).toMatchObject({ status: "invalid", fields: ["surplus"] });
  });
});

describe("the total of a task", () => {
  async function task(title: string, parentId: string | null = null) {
    const id = randomUUID();
    await database.pool.query(
      "insert into tasks (id, title, parent_id, position) values ($1, $2, $3, 1)",
      [id, title, parentId],
    );
    return id;
  }
  const focused = (taskId: string, seconds: number) =>
    database.pool.query(
      `insert into focus_sessions (task_id, kind, status, planned_seconds, started_at, ended_at)
       values ($1, 'focus', 'completed', 3600, now() - interval '2 hours',
         now() - interval '2 hours' + $2 * interval '1 second')`,
      [taskId, seconds],
    );
  const total = async (id: string) => (await (await get(`?total=${id}`)).json()).total;

  it("counts finished sessions, those of subtasks for the parent too", async () => {
    const parent = await task("Demo");
    const sub = await task("Demo step", parent);
    await focused(parent, 600);
    await focused(sub, 300);
    const running = { type: "start", input: { id: randomUUID(), kind: "focus", taskId: parent } };
    await post(running);
    const body = await (await get(`?total=${parent}`)).json();
    expect(body).toMatchObject({ total: 900, state: { session: { taskId: parent } } });
    expect(await total(sub)).toBe(300);
    expect((await (await get()).json()).total).toBeUndefined();
  });

  it("is zero for an unknown task and for one in the trash", async () => {
    const id = await task("Demo");
    await focused(id, 600);
    expect(await total(randomUUID())).toBe(0);
    await database.pool.query("update tasks set deleted_at = now() where id = $1", [id]);
    expect(await total(id)).toBe(0);
  });

  it("takes one task ID and a session", async () => {
    const id = await task("Demo");
    for (const query of ["total=", "total=demo", `total=${id}&total=${id}`, `total=${id},${id}`]) {
      expect((await get(`?${query}`)).status).toBe(400);
    }
    app.loggedIn = false;
    expect((await get(`?total=${id}`)).status).toBe(401);
  });
});

describe("the task of the last focus session of today", () => {
  it("is named while it is open", async () => {
    const id = randomUUID();
    await database.pool.query("insert into tasks (id, title, position) values ($1, 'Demo', 1)", [
      id,
    ]);
    const session = randomUUID();
    await post({ type: "start", input: { id: session, kind: "focus", taskId: id } });
    await post({ type: "finish", id: session, input: { expectedVersion: 1 } });
    const last = async () => (await (await get()).json()).state.lastTask;
    expect(await last()).toEqual({ id, title: "Demo" });

    await database.pool.query(
      "update tasks set status = 'completed', completed_at = now() where id = $1",
      [id],
    );
    expect(await last()).toBeNull();
    await database.pool.query(
      "update tasks set status = 'open', completed_at = null, deleted_at = now() where id = $1",
      [id],
    );
    expect(await last()).toBeNull();
  });
});

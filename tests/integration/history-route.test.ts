// The route of the history, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase } from "./support/services";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? {} : null),
  requireSession: async () => ({}),
}));

let database: ServiceDatabase;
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

const h = helpers(() => database);
const { db, done, task } = h;

describe("/api/history", () => {
  const origin = "http://daymo.test";
  const get = async (query = "") => {
    const { GET } = await import("@/app/api/history/route");
    return GET(new Request(`${origin}/api/history${query}`));
  };
  const post = async (body: unknown, from = origin) => {
    const { POST } = await import("@/app/api/history/route");
    const headers = { Origin: from, Host: "daymo.test" };
    return POST(
      new Request(`${origin}/api/history`, { method: "POST", headers, body: JSON.stringify(body) }),
    );
  };

  it("reads pages and undoes", async () => {
    const one = await task({ title: "A" });
    const { changeId } = await done(tasks.completeTask("ui", one.id, {}, db()));

    const page = await (await get("?limit=1")).json();
    expect(page.entries).toMatchObject([{ changeId, actor: "ui" }]);
    const item = `?kind=task&id=${one.id}&before=${page.nextBefore}`;
    expect((await (await get(item)).json()).entries).toHaveLength(1);

    const answer = await post({ type: "undo", changeId });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    expect(await answer.json()).toEqual({
      result: { status: "ok", value: { undone: changeId }, changeId: expect.any(String) },
    });
    expect(await (await post({ type: "undo", changeId })).json()).toMatchObject({
      result: { status: "refused", reason: "already_undone" },
    });
    expect((await h.getTask(one.id)).status).toBe("open");
  });

  it.each(["?limit=abc", "?limit=", "?before=-1", "?kind=task", "?id=x"])(
    "refuses %s",
    async (query) => {
      expect((await get(query)).status).toBe(400);
    },
  );

  it("refuses other origins, other bodies and requests without a session", async () => {
    const { changeId } = await done(tasks.createTask("ui", { title: "A" }, db()));
    expect((await post({ type: "undo", changeId }, "http://evil.test")).status).toBe(403);
    expect((await post({ type: "redo", changeId })).status).toBe(400);
    app.loggedIn = false;
    expect((await get()).status).toBe(401);
    expect((await post({ type: "undo", changeId })).status).toBe(401);
    expect(await h.auditCount()).toBe(1);
  });
});

// The route of the search view. A project can be removed by someone else at any
// moment, also while a request is handled.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

const gone = "0198a000-0000-7000-8000-000000000001";
const state = vi.hoisted(() => ({ db: undefined as unknown }));

vi.mock("@/server/auth/protected", () => ({
  protectedRoute: (handler: (session: object, request: Request) => unknown) => (request: Request) =>
    handler({ userId }, request),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => state.db }));
// A separate read of the projects still has one that the search no longer finds.
vi.mock("@/server/services/projects", async (original) => {
  const projects = await original<typeof import("@/server/services/projects")>();
  return {
    ...projects,
    listProjects: async (...args: Parameters<typeof projects.listProjects>) => {
      const result = await projects.listProjects(...args);
      return result.status === "ok"
        ? { ...result, value: [...result.value, { id: gone }] }
        : result;
    },
  };
});

let database: Awaited<ReturnType<typeof openServiceDatabase>>;

beforeAll(async () => {
  database = await openServiceDatabase();
  state.db = database.db;
});
afterAll(async () => {
  await database?.close();
});

async function ask(body: object) {
  const { POST } = await import("@/app/api/tasks/search/route");
  const headers = {
    origin: "http://app.test",
    host: "app.test",
    "content-type": "application/json",
  };
  return POST(
    new Request("http://app.test/api/tasks/search", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
}

describe("a project that is removed while the search is handled", () => {
  it.each([
    { type: "search", shown: [] },
    { type: "recheck", ids: [] },
  ])("is left out and counted, not a server error ($type)", async (body) => {
    value(await tasks.createTask(ui, { title: "in the inbox" }, database.db));
    const response = await ask({ ...body, query: `project=${gone}` });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ dropped: { projects: 1, tags: 0 } });
  });
});

describe("opening a result", () => {
  it("gets an older completed task with its subtasks", async () => {
    const parent = value(await tasks.createTask(ui, { title: "old" }, database.db));
    value(await tasks.createTask(ui, { title: "part", parentId: parent.id }, database.db));
    value(await tasks.completeTask(ui, parent.id, {}, database.db));
    const response = await ask({ type: "task", id: parent.id });
    expect(await response.json()).toMatchObject({
      task: { title: "old", status: "completed", subtasks: [{ title: "part" }] },
    });
  });

  it("gets a series with the date that it shows, as the lists have it", async () => {
    const series = value(
      await tasks.createTask(
        ui,
        { title: "weekly", dueDate: "2020-01-06", recurrenceRule: "FREQ=WEEKLY" },
        database.db,
      ),
    );
    const response = await ask({ type: "task", id: series.id });
    const { task } = await response.json();
    // The last missed Monday, not the first one.
    expect(task.dueDate > "2020-01-06").toBe(true);
    expect(task.nextDate > task.dueDate).toBe(true);
  });

  it("says that a task is gone", async () => {
    const response = await ask({ type: "task", id: gone });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ task: null });
  });
});

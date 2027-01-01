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
});

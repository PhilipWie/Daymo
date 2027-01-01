// Deleting for good through the route of the trash, against a real database.
import { createTranslator } from "next-intl";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => ({ userId }),
  requireSession: async () => ({ userId }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: "de", messages: de, namespace } as never),
}));
vi.mock("@/server/services/user-settings", () => ({
  getUserTimeZone: async () => "Europe/Berlin",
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

describe("/api/trash", () => {
  it("deletes a task for good, so that its text is gone from the database", async () => {
    const { POST } = await import("@/app/api/trash/route");
    const db = database.db;
    const input = { title: "secret-title", notes: "secret-notes" };
    const { id } = value(await tasks.createTask(ui, input, db));
    value(await tasks.trashTask(ui, id, {}, db));
    const holding = async () =>
      (
        await database.pool.query(
          `select 1 from tasks where concat(title, notes) like '%secret-%'
           union all select 1 from audit_log where concat(before, after) like '%secret-%'`,
        )
      ).rowCount;
    expect(await holding()).toBeGreaterThan(0);
    const { entries } = value(await trash.listTrash(ui, {}, db));

    const origin = "http://daymo.test";
    const response = await POST(
      new Request(`${origin}/api/trash`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Host: "daymo.test" },
        body: JSON.stringify({ type: "delete", kind: "task", id, mark: entries[0]!.mark, pages: 1 }),
      }),
    );

    expect((await response.json()).result).toEqual({ status: "deleted" });
    expect(await holding()).toBe(0);
    const last = await database.pool.query(
      "select action, actor, before, after from audit_log order by seq desc limit 1",
    );
    expect(last.rows).toEqual([{ action: "delete", actor: "ui", before: null, after: null }]);
  });
});

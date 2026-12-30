import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "./support/database";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
  vi.stubEnv("DATABASE_URL", database.url);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
});

describe("getDb", () => {
  it("keeps one pool across module reloads", async () => {
    const first = (await import("@/server/db/client")).getDb();
    vi.resetModules();
    const second = (await import("@/server/db/client")).getDb();

    expect(second.$client).toBe(first.$client);
    await expect(first.$client.query("select 1 as one")).resolves.toMatchObject({
      rows: [{ one: 1 }],
    });
    await first.$client.end();
  });
});

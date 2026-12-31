// What the route of the tasks refuses, with a session and against a real database.
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { sessionCookieName } from "@/server/auth/cookie";
import { getDb } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import { login } from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";

import { createTestDatabase } from "./support/database";

// The cookie of the request. The session behind it is a real one.
const cookie = vi.hoisted(() => ({ token: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === sessionCookieName ? { value: cookie.token } : undefined),
  }),
}));

const user = { DAYMO_USERNAME: "demo", DAYMO_INITIAL_PASSWORD: "demo-password-1234567" };
const origin = "http://daymo.test";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  await createInitialUser("system", database.url, user);
  vi.stubEnv("DATABASE_URL", database.url);
  const session = await login("ui", {
    username: user.DAYMO_USERNAME,
    password: user.DAYMO_INITIAL_PASSWORD,
  });
  if (session.status !== "ok") throw new Error("Expected a session");
  cookie.token = session.token;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await getDb().$client.end();
  await database?.drop();
});

const post = async (title: string, type = "application/json") => {
  const { POST } = await import("@/app/api/tasks/route");
  return POST(
    new Request(`${origin}/api/tasks`, {
      method: "POST",
      headers: { Origin: origin, Host: "daymo.test", "Content-Type": type },
      body: JSON.stringify({ type: "create", input: { title } }),
    }),
  );
};

const count = async () =>
  (await getDb().$client.query("select count(*)::int as n from tasks")).rows[0].n as number;

describe("/api/tasks", () => {
  it.each([
    ["another content type", 415, () => post("A", "text/plain")],
    ["a body over the limit", 413, () => post("x".repeat(600_000))],
  ])("refuses %s", async (_name, status, send) => {
    expect((await send()).status).toBe(status);
    expect(await count()).toBe(0);
  });

  // Next.js answers an error of a route with 500 and no details.
  it("fails in time, without query details, while a lock is held", async () => {
    const holder = new Client({ connectionString: database.url });
    await holder.connect();
    try {
      await holder.query("begin");
      await holder.query("lock table audit_log in exclusive mode");

      const started = Date.now();
      const error = await post("Secret title").then(
        () => {
          throw new Error("Expected an error");
        },
        (failure: Error) => failure,
      );

      expect(Date.now() - started).toBeLessThan(SEND_TIMEOUT);
      expect(error.message).toBe("Database query failed (55P03).");
      expect(error.cause).toBeUndefined();
      expect(JSON.stringify(error) + error.stack).not.toContain("Secret");
    } finally {
      await holder.end();
    }
    expect(await count()).toBe(0);
    expect((await post("Free again")).status).toBe(200);
  });
});

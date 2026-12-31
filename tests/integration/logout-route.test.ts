// The logout route, against a real database, with the session handling of the app.
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionCookieName } from "@/server/auth/cookie";
import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { findSession, login } from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";

import { createTestDatabase, withClient } from "./support/database";

// The route takes the database of the app and the cookies of the request.
const app = vi.hoisted(() => ({
  database: undefined as unknown,
  token: undefined as string | undefined,
  set: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === sessionCookieName && app.token ? { name, value: app.token } : undefined,
    set: app.set,
  }),
  headers: async () => new Headers(),
}));

const username = "test-user-marker";
const password = "test-password-marker";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: Database;

const query = (text: string) =>
  withClient(database.url, async (client) => (await client.query(text)).rows);
const sessions = async () => (await query("select count(*)::int as n from sessions"))[0].n;

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  pool = new Pool({ connectionString: database.url });
  db = drizzle(pool, { schema, casing: "snake_case" });
  app.database = db;
  await createInitialUser("system", database.url, {
    DAYMO_USERNAME: username,
    DAYMO_INITIAL_PASSWORD: password,
  });
});
afterAll(async () => {
  await pool.end();
  await database.drop();
});
beforeEach(async () => {
  await query("delete from sessions");
  app.token = undefined;
  app.set.mockClear();
});

async function signIn() {
  const result = await login("ui", { username, password }, db);
  if (result.status !== "ok") throw new Error(`Login failed: ${result.status}`);
  return result.token;
}

// As behind a proxy: the app is reached on another address than the browser uses.
async function post(origin: string | null = "https://daymo.example.test") {
  const { POST } = await import("@/app/logout/route");
  const headers = new Headers({ Host: "127.0.0.1:3000", "X-Forwarded-Host": "daymo.example.test" });
  if (origin) headers.set("Origin", origin);
  return POST(new Request("http://127.0.0.1:3000/logout", { method: "POST", headers }));
}

function expectLoggedOut(response: Response) {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/login");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("clear-site-data")).toBe('"cache"');
  expect(app.set).toHaveBeenCalledExactlyOnceWith(
    sessionCookieName,
    "",
    expect.objectContaining({ maxAge: 0, path: "/", httpOnly: true }),
  );
}

describe("POST /logout", () => {
  it("ends this session only and removes the cookie", async () => {
    const other = await signIn();
    app.token = await signIn();

    expectLoggedOut(await post());

    expect(await findSession("ui", app.token, db)).toBeNull();
    expect(await findSession("ui", other, db)).not.toBeNull();
  });

  it.each([
    ["from another site", "https://attacker.example"],
    ["from the address behind the proxy", "http://127.0.0.1:3000"],
    ["without an origin", null],
    ["with an opaque origin", "null"],
  ])("refuses a request %s and changes nothing", async (_, origin) => {
    app.token = await signIn();

    const response = await post(origin);

    expect(response.status).toBe(403);
    expect(response.headers.get("clear-site-data")).toBeNull();
    expect(app.set).not.toHaveBeenCalled();
    expect(await findSession("ui", app.token, db)).not.toBeNull();
  });

  it("leads to the login with an expired session", async () => {
    app.token = await signIn();
    await query("update sessions set expires_at = now() - interval '1 minute'");

    expectLoggedOut(await post());
  });

  it("leads to the login without a session and ends none", async () => {
    await signIn();

    expectLoggedOut(await post());

    expect(await sessions()).toBe(1);
  });

  it("leads back into the app if the session cannot be ended", async () => {
    app.token = await signIn();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await query(`create function refuse() returns trigger language plpgsql
      as $$ begin raise exception 'refused-marker'; end $$`);
    await query("create trigger refuse before delete on sessions execute function refuse()");

    try {
      const response = await post();

      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/settings?logout=failed");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("clear-site-data")).toBeNull();
      expect(app.set).not.toHaveBeenCalled();
      expect(await findSession("ui", app.token, db)).not.toBeNull();
      expect(logged).toHaveBeenCalledExactlyOnceWith(
        "Logout failed: Database query failed (P0001).",
      );
    } finally {
      await query("drop trigger refuse on sessions");
      await query("drop function refuse");
      logged.mockRestore();
    }
  });

  it("has no handler for a plain visit", async () => {
    expect(Object.keys(await import("@/app/logout/route"))).toEqual(["POST"]);
  });
});

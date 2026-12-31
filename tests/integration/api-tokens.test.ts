// The tokens for agents against a real database (M-MCP-02, M-MCP-03).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { maxActiveApiTokens } from "@/lib/api-token";
import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import {
  authenticateToken,
  createApiToken,
  listApiTokens,
  MAX_TOKEN_FAILURES,
  revokeApiToken,
  TOKEN_WINDOW_MINUTES,
} from "@/server/services/api-tokens";
import { login, type Session } from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";

import { createTestDatabase, withClient } from "./support/database";

const password = randomBytes(18).toString("base64url");
const env = { DAYMO_USERNAME: "demo", DAYMO_INITIAL_PASSWORD: password };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: Database;
let session: Session;
/** Someone else. There can be no second user yet, so this one does not exist. */
let stranger: Session;
let logged: unknown[][];
// Each test starts in a window of its own for failed attempts.
let clock = Date.now();

const query = <Row = Record<string, unknown>>(text: string) =>
  withClient(database.url, async (client) => (await client.query(text)).rows as Row[]);

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  pool = new Pool({ connectionString: database.url });
  pool.on("error", () => {});
  db = drizzle(pool, { schema, casing: "snake_case" });
});
afterAll(async () => {
  await pool?.end();
  await database?.drop();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock += 2 * TOKEN_WINDOW_MINUTES * 60_000;
  vi.setSystemTime(clock);
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args));
  }
  await query("delete from users");
  await query("delete from login_failures");
  await createInitialUser("system", database.url, env);
  const [user] = await query<{ id: string }>("select id from users");
  session = { actor: "ui", userId: user!.id, sessionId: randomUUID(), username: "demo", locale: "de" };
  stranger = { ...session, userId: randomUUID() };
  logged = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function create(name = "Agent", scope = "read") {
  const result = await createApiToken(session, { name, scope }, db);
  if (result.status !== "ok") throw new Error(`Not created: ${result.status}`);
  const [newest] = await query<{ id: string }>("select id from api_tokens order by id desc limit 1");
  return { token: result.token, id: newest!.id };
}

const check = (token: string | undefined) => authenticateToken(token, db);
const unknownToken = () => `daymo_${randomBytes(32).toString("base64url")}`;

describe("creating and listing", () => {
  it("hands out the token once and stores only its hash", async () => {
    const { token } = await create("  Agent  ", "read_write");

    expect(token).toMatch(/^daymo_[A-Za-z0-9_-]{43}$/);
    const rows = await query("select * from api_tokens");
    expect(rows).toEqual([
      expect.objectContaining({
        user_id: session.userId,
        name: "Agent",
        scope: "read_write",
        token_hash: createHash("sha256").update(token).digest("hex"),
        last_used_at: null,
        revoked_at: null,
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain(token.slice("daymo_".length));

    const listed = await listApiTokens(session, db);
    expect(Object.keys(listed[0]!).sort()).toEqual(
      ["createdAt", "id", "lastUsedAt", "name", "revokedAt", "scope"],
    );
    expect(await query("select 1 from audit_log")).toEqual([]);
    expect(logged).toEqual([]);
  });

  it.each([
    ["a blank name", { name: "  ", scope: "read" }],
    ["a name that is too long", { name: "a".repeat(101), scope: "read" }],
    ["a null character", { name: "a\0b", scope: "read" }],
    ["an unknown scope", { name: "Agent", scope: "admin" }],
    ["no scope", { name: "Agent" }],
    ["nothing", null],
  ])("refuses %s", async (_, input) => {
    expect(await createApiToken(session, input, db)).toEqual({ status: "invalid" });
    expect(await query("select 1 from api_tokens")).toEqual([]);
  });

  it("counts the characters of a name as the database does", async () => {
    await create("\u{1F916}".repeat(100));
    expect(await listApiTokens(session, db)).toHaveLength(1);
  });

  it("is limited to the active tokens, also with parallel requests", async () => {
    await query(
      `insert into api_tokens (user_id, name, token_hash, scope)
       select '${session.userId}', 'Agent', 'hash-' || n, 'read'
       from generate_series(1, ${maxActiveApiTokens - 1}) n`,
    );
    const input = { name: "Agent", scope: "read" };

    const results = await Promise.all([
      createApiToken(session, input, db),
      createApiToken(session, input, db),
      createApiToken(session, input, db),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["full", "full", "ok"]);

    const [first] = await listApiTokens(session, db);
    await revokeApiToken(session, first!.id, db);
    expect((await createApiToken(session, input, db)).status).toBe("ok");
  });

  it("lists the revoked ones after the active ones, the newest first", async () => {
    const old = await create("old");
    const gone = await create("gone");
    await create("new");
    await revokeApiToken(session, gone.id, db);

    expect((await listApiTokens(session, db)).map((token) => token.name)).toEqual([
      "new",
      "old",
      "gone",
    ]);
    expect(old.token).not.toBe(gone.token);
  });
});

describe("another user", () => {
  it("neither sees nor revokes the tokens", async () => {
    const { token, id } = await create();

    expect(await listApiTokens(stranger, db)).toEqual([]);
    expect(await revokeApiToken(stranger, id, db)).toBe(false);
    expect((await check(token)).status).toBe("ok");
  });
});

describe("revoking", () => {
  it("works at once, and a second time changes nothing", async () => {
    const { token, id } = await create();

    expect(await revokeApiToken(session, id, db)).toBe(true);
    const [first] = await listApiTokens(session, db);
    expect(await revokeApiToken(session, id, db)).toBe(true);
    const [second] = await listApiTokens(session, db);

    expect(first!.revokedAt).toBeInstanceOf(Date);
    expect(second!.revokedAt).toEqual(first!.revokedAt);
    expect(await check(token)).toEqual({ status: "invalid" });
  });

  it.each([randomUUID(), "not-an-id", undefined])("does not know %s", async (id) => {
    expect(await revokeApiToken(session, id, db)).toBe(false);
  });
});

describe("authenticating", () => {
  it("returns user, token and scope", async () => {
    const { token, id } = await create("Agent", "read_write");

    expect(await check(token)).toEqual({
      status: "ok",
      userId: session.userId,
      tokenId: id,
      scope: "read_write",
    });
  });

  it("answers a revoked, unknown or malformed token alike", async () => {
    const revoked = await create();
    await revokeApiToken(session, revoked.id, db);
    const { token } = await create();

    for (const wrong of [
      revoked.token,
      unknownToken(),
      undefined,
      "",
      "daymo_short",
      `${token} `,
      token.slice("daymo_".length),
    ]) {
      expect(await check(wrong)).toEqual({ status: "invalid" });
    }
  });

  it("does not ask the database about a malformed token", async () => {
    const select = vi.spyOn(db, "select");
    await check("daymo_short");
    expect(select).not.toHaveBeenCalled();
  });

  it("limits failed attempts, without an effect on valid tokens and the login", async () => {
    const { token } = await create();
    for (let attempt = 0; attempt < MAX_TOKEN_FAILURES; attempt++) {
      expect(await check(unknownToken())).toEqual({ status: "invalid" });
    }
    const refused = unknownToken();
    expect(await check(refused)).toEqual({ status: "limited" });
    expect(await check("malformed")).toEqual({ status: "limited" });

    expect((await check(token)).status).toBe("ok");
    expect((await login("ui", { username: "demo", password }, db)).status).toBe("ok");
    expect(await query("select 1 from login_failures")).toEqual([]);

    // One line for the window, without the token or its hash.
    expect(logged).toEqual([[expect.stringMatching(/^\S+ Rejected API token: limited$/)]]);

    vi.setSystemTime(clock + TOKEN_WINDOW_MINUTES * 60_000);
    expect(await check(refused)).toEqual({ status: "invalid" });
  });

  it("writes the last use at most once a minute", async () => {
    const { token } = await create();
    const lastUse = async () => (await listApiTokens(session, db))[0]!.lastUsedAt!;
    const usedSince = (seconds: number) =>
      query(`update api_tokens set last_used_at = now() - interval '${seconds} seconds'`);

    await check(token);
    expect(await lastUse()).toBeInstanceOf(Date);

    await usedSince(30);
    const recent = await lastUse();
    await check(token);
    expect(await lastUse()).toEqual(recent);

    await usedSince(90);
    const older = await lastUse();
    await check(token);
    expect((await lastUse()).getTime()).toBeGreaterThan(older.getTime());
  });

  it("accepts the token although its last use cannot be written", async () => {
    const { token } = await create();
    await query(
      `create function refuse_write() returns trigger language plpgsql
       as $$ begin raise exception 'no'; end $$`,
    );
    await query(
      "create trigger refuse_write before update on api_tokens for each row execute function refuse_write()",
    );
    try {
      expect((await check(token)).status).toBe("ok");
      expect((await listApiTokens(session, db))[0]!.lastUsedAt).toBeNull();
    } finally {
      await query("drop function refuse_write cascade");
    }
  });
});

describe("a failing database", () => {
  /** Everything that a log of the error could show. */
  async function thrown(run: Promise<unknown>) {
    const error = await run.then(
      () => expect.fail("It did not fail."),
      (reason: Error) => reason,
    );
    return [error.message, String(error.cause), error.stack, inspect(error, { depth: 10 })].join();
  }

  it("names neither the token nor its hash when the lookup fails", async () => {
    const { token } = await create();
    await query("alter table api_tokens rename to api_tokens_away");
    try {
      const text = await thrown(check(token));
      expect(text).toContain("Database query failed (42P01).");
      expect(text).not.toContain(token);
      expect(text).not.toContain(createHash("sha256").update(token).digest("hex"));
    } finally {
      await query("alter table api_tokens_away rename to api_tokens");
    }
  });

  it("names neither a token nor a hash when the insert fails", async () => {
    // The worst case: the database quotes the hash itself.
    await query(
      `create function refuse_insert() returns trigger language plpgsql
       as $$ begin raise exception 'no %', new.token_hash; end $$`,
    );
    await query(
      "create trigger refuse_insert before insert on api_tokens for each row execute function refuse_insert()",
    );
    try {
      const text = await thrown(createApiToken(session, { name: "Agent", scope: "read" }, db));
      expect(text).toContain("Database query failed (P0001).");
      expect(text).not.toMatch(/[0-9a-f]{64}|daymo_[A-Za-z0-9_-]{43}/);
      expect(logged).toEqual([]);
    } finally {
      await query("drop function refuse_insert cascade");
    }
  });
});

describe("the table", () => {
  const insert = (name: string, scope: string) =>
    db.insert(schema.apiTokens).values({
      userId: session.userId,
      name,
      scope: scope as "read",
      tokenHash: randomUUID(),
    });

  it.each([
    ["a blank name", " ", "read", "api_tokens_name_check"],
    ["a long name", "a".repeat(101), "read", "api_tokens_name_check"],
    ["an unknown scope", "Agent", "admin", "api_tokens_scope_check"],
  ])("refuses %s", async (_, name, scope, constraint) => {
    await expect(insert(name, scope)).rejects.toMatchObject({ cause: { constraint } });
  });

  it("loses the tokens with their user", async () => {
    await create();
    await query("delete from users");
    expect(await query("select 1 from api_tokens")).toEqual([]);
  });
});

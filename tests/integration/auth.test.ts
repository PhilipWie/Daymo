import { argon2, createHash } from "node:crypto";

import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { argon2Parameters, hashPassword } from "@/server/auth/password";
import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import {
  changePassword,
  findSession,
  login,
  logout,
  logoutOtherDevices,
} from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";
import {
  getUserTimeZone,
  setUserLocale,
  setUserTimeZone,
} from "@/server/services/user-settings";

import { createTestDatabase, withClient } from "./support/database";

// Counts the hashes. It still computes them.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, argon2: vi.fn(actual.argon2) };
});

const username = "test-user-marker";
const password = "test-password-marker";
const newPassword = "another-password-marker";
const env = { DAYMO_USERNAME: username, DAYMO_INITIAL_PASSWORD: password };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: Database;
let logged: unknown[][];

function connect() {
  pool = new Pool({ connectionString: database.url });
  db = drizzle(pool, { schema, casing: "snake_case" });
}

const query = (text: string) =>
  withClient(database.url, async (client) => (await client.query(text)).rows);

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  connect();
});
afterAll(async () => {
  await pool.end();
  await database.drop();
});

beforeEach(async () => {
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args));
  }
  await query("delete from users");
  await query("delete from login_failures");
  await createInitialUser("system", database.url, env);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const attempt = (input: Partial<{ username: string; password: string; previousToken: string }> = {}) =>
  login("ui", { username, password, ...input }, db);

async function signIn(previousToken?: string) {
  const result = await attempt({ previousToken });
  if (result.status !== "ok") throw new Error(`Login failed: ${result.status}`);
  return result.token;
}

async function sessionFor(token: string) {
  const session = await findSession("ui", token, db);
  if (!session) throw new Error("No session.");
  return session;
}

const count = async (table: "sessions" | "login_failures" | "users") =>
  Number((await query(`select count(*) from ${table}`))[0].count);

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

describe("first user", () => {
  it("creates one user when two runs start at once", async () => {
    await query("delete from users");

    const results = await Promise.all([
      createInitialUser("system", database.url, env),
      createInitialUser("system", database.url, env),
    ]);

    expect(results.sort()).toEqual([false, true]);
    expect(await count("users")).toBe(1);
  });
});

describe("login", () => {
  it("creates a session and stores neither the password nor the token", async () => {
    const token = await signIn();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sessionFor(token)).toMatchObject({ actor: "ui", locale: "de" });
    const [session] = await query(
      `select token_hash,
              extract(epoch from expires_at - created_at)::float8 / 86400 as days
       from sessions`,
    );
    expect(session.token_hash).toBe(hashOf(token));
    expect(session.days).toBeCloseTo(90, 3);
    const stored = JSON.stringify([
      await query("select * from users"),
      await query("select * from sessions"),
    ]);
    expect(stored).not.toContain(token);
    expect(stored).not.toContain(password);
  });

  it("answers a wrong username and a wrong password the same way", async () => {
    const wrongUser = await attempt({ username: "nobody" });
    const wrongPassword = await attempt({ password: "not-the-password" });

    expect(wrongUser).toEqual({ status: "invalid" });
    expect(wrongPassword).toEqual(wrongUser);
    expect(await count("login_failures")).toBe(2);
    expect(await count("sessions")).toBe(0);
  });

  // Instead of measuring the time, which depends on the load of the machine.
  it.each([
    ["an unknown username", { username: "nobody" }],
    ["a wrong password", { password: "not-the-password" }],
  ])("computes exactly one hash with the same parameters for %s", async (_, input) => {
    vi.mocked(argon2).mockClear();

    await attempt(input);

    expect(argon2).toHaveBeenCalledOnce();
    const [algorithm, { memory, passes, parallelism, tagLength }] = vi.mocked(argon2).mock.calls[0]!;
    expect({ algorithm, memory, passes, parallelism, tagLength }).toEqual({
      algorithm: "argon2id",
      ...argon2Parameters,
      tagLength: 32,
    });
  });

  it("gives a new token each time and replaces the one that came along", async () => {
    const planted = "A".repeat(43);
    const first = await signIn(planted);
    expect(first).not.toBe(planted);
    expect(await findSession("ui", planted, db)).toBeNull();

    const second = await signIn(first);

    expect(second).not.toBe(first);
    expect(await findSession("ui", first, db)).toBeNull();
    expect(await count("sessions")).toBe(1);
  });

  it("deletes expired sessions", async () => {
    await signIn();
    await signIn();
    await signIn();
    await query(`update sessions set expires_at = now() - interval '1 second'
      where id = (select id from sessions order by id limit 1)`);
    await query(`update sessions set last_used_at = now() - interval '31 days'
      where id = (select id from sessions order by id desc limit 1)`);

    await signIn();

    expect(await count("sessions")).toBe(2);
  });
});

describe("sessions", () => {
  it.each([
    ["by last use", "last_used_at = now() - interval '30 days 1 minute'"],
    ["by total age", "expires_at = now() - interval '1 second', last_used_at = now()"],
  ])("expire %s", async (_, change) => {
    const token = await signIn();
    await query(`update sessions set ${change}`);

    expect(await findSession("ui", token, db)).toBeNull();
  });

  it("stay valid within 30 days of the last use", async () => {
    const token = await signIn();
    await query("update sessions set last_used_at = now() - interval '29 days'");

    expect(await findSession("ui", token, db)).not.toBeNull();
  });

  it("record the use at most once an hour", async () => {
    const token = await signIn();
    const lastUsed = async () =>
      (await query("select extract(epoch from now() - last_used_at)::float8 as age from sessions"))[0]
        .age as number;

    await query("update sessions set last_used_at = now() - interval '50 minutes'");
    await sessionFor(token);
    expect(await lastUsed()).toBeGreaterThan(2900);

    await query("update sessions set last_used_at = now() - interval '2 hours'");
    await sessionFor(token);
    expect(await lastUsed()).toBeLessThan(60);
  });

  it.each([
    ["nothing", () => undefined],
    ["an empty value", () => ""],
    ["a changed token", (token: string) => (token[0] === "A" ? "B" : "A") + token.slice(1)],
    ["a longer token", (token: string) => `${token}x`],
    ["the stored hash", (token: string) => hashOf(token)],
  ])("are not found with %s", async (_, change) => {
    const token = await signIn();

    expect(await findSession("ui", change(token), db)).toBeNull();
  });

  it("end with the logout", async () => {
    const token = await signIn();
    const other = await signIn();

    await logout(await sessionFor(token), db);

    expect(await findSession("ui", token, db)).toBeNull();
    expect(await findSession("ui", other, db)).not.toBeNull();
  });

  it("of other devices end on request", async () => {
    const other = await signIn();
    const token = await signIn();

    await logoutOtherDevices(await sessionFor(token), db);

    expect(await findSession("ui", other, db)).toBeNull();
    expect(await findSession("ui", token, db)).not.toBeNull();
  });
});

describe("limit of failed attempts", () => {
  const fail = () => attempt({ password: "not-the-password" });
  const failTimes = async (times: number) => {
    for (let index = 0; index < times; index++) expect(await fail()).toEqual({ status: "invalid" });
  };

  it("rejects even the right password after five failures and says how long", async () => {
    await failTimes(5);

    expect(await attempt()).toEqual({ status: "limited", retryInMinutes: 15 });
    // Rejected attempts do not extend the wait.
    expect(await count("login_failures")).toBe(5);

    await query("update login_failures set created_at = created_at - interval '10 minutes'");
    expect(await attempt()).toEqual({ status: "limited", retryInMinutes: 5 });
    await query("update login_failures set created_at = created_at - interval '6 minutes'");
    expect((await attempt()).status).toBe("ok");
    expect(await count("login_failures")).toBe(0);
  });

  it("is reset by a successful login", async () => {
    await failTimes(4);
    await signIn();

    await failTimes(5);
  });

  it("holds when attempts arrive at once", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, fail));

    expect(results.filter(({ status }) => status === "invalid")).toHaveLength(5);
    expect(results.filter(({ status }) => status === "limited")).toHaveLength(15);
    expect(await count("login_failures")).toBe(5);
  });

  it("survives a restart", async () => {
    await failTimes(5);

    await pool.end();
    connect();

    expect((await attempt()).status).toBe("limited");
  });

  it("removes old rows", async () => {
    await query(`insert into login_failures (created_at)
      select now() - interval '1 hour' from generate_series(1, 9)`);

    await failTimes(1);

    expect(await count("login_failures")).toBe(1);
  });

  it("leaves existing sessions alone", async () => {
    const token = await signIn();
    await failTimes(5);

    expect(await findSession("ui", token, db)).not.toBeNull();
  });
});

describe("password change", () => {
  const change = async (token: string, currentPassword = password) =>
    changePassword(await sessionFor(token), { currentPassword, newPassword }, db);

  it("ends all other sessions and renews the current token", async () => {
    const other = await signIn();
    const token = await signIn();
    const [before] = await query("select expires_at from sessions order by id desc limit 1");

    const result = await change(token);

    if (result.status !== "ok") throw new Error(result.status);
    expect(result.expiresAt).toEqual(before.expires_at);
    expect(await findSession("ui", other, db)).toBeNull();
    expect(await findSession("ui", token, db)).toBeNull();
    expect(await findSession("ui", result.token, db)).not.toBeNull();
    expect(await count("sessions")).toBe(1);
    expect((await attempt()).status).toBe("invalid");
    expect((await attempt({ password: newPassword })).status).toBe("ok");
  });

  it("needs the current password and counts failures against the login limit", async () => {
    const token = await signIn();
    for (let index = 0; index < 5; index++) {
      expect(await change(token, "not-the-password")).toEqual({ status: "invalid" });
    }

    expect((await change(token)).status).toBe("limited");
    expect((await attempt()).status).toBe("limited");
    expect(await findSession("ui", token, db)).not.toBeNull();
  });

  it("changes nothing when the session ended meanwhile", async () => {
    const token = await signIn();
    const session = await sessionFor(token);
    await query("delete from sessions");

    const result = await changePassword(session, { currentPassword: password, newPassword }, db);

    expect(result).toEqual({ status: "ended" });
    expect((await attempt()).status).toBe("ok");
  });
});

/**
 * Holds the row of the user locked while `run` starts, until `waiters` of its
 * queries wait for a lock. So they have checked the password but not written yet.
 * Then runs `meanwhile` in the locking transaction and commits.
 */
async function whileUserIsLocked<T>(
  waiters: number,
  run: () => Promise<T>,
  meanwhile: (client: Client) => Promise<unknown> = async () => {},
): Promise<T> {
  return withClient(database.url, async (holder) => {
    await holder.query("begin");
    await holder.query("select 1 from users for update");
    const pending = run();
    // A failure is reported by the `await` below.
    pending.catch(() => {});
    await expect
      .poll(async () => {
        const [waiting] = await query(`select count(*) from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`);
        return Number(waiting.count);
      })
      .toBe(waiters);
    await meanwhile(holder);
    await holder.query("commit");
    return pending;
  });
}

describe("races with a password change", () => {
  const otherHash = () => hashPassword("changed-meanwhile-marker");
  const changeTo = (hash: string) => (client: Client) =>
    client.query("update users set password_hash = $1", [hash]);
  const storedHash = async () => (await query("select password_hash from users"))[0].password_hash;

  it("creates no session when the password changes after a login checked it", async () => {
    const hash = await otherHash();

    const result = await whileUserIsLocked(1, () => attempt(), changeTo(hash));

    expect(result).toEqual({ status: "invalid" });
    expect(await count("sessions")).toBe(0);
  });

  it("does not overwrite a password that changed after a change checked it", async () => {
    const token = await signIn();
    const session = await sessionFor(token);
    const hash = await otherHash();

    const result = await whileUserIsLocked(
      1,
      () => changePassword(session, { currentPassword: password, newPassword }, db),
      changeTo(hash),
    );

    expect(result).toEqual({ status: "invalid" });
    expect(await storedHash()).toBe(hash);
    expect(await findSession("ui", token, db)).not.toBeNull();
  });

  it("lets only one of two parallel changes through", async () => {
    const passwords = [newPassword, "third-password-marker"];
    const devices = [await sessionFor(await signIn()), await sessionFor(await signIn())];

    const results = await whileUserIsLocked(2, () =>
      Promise.all(
        devices.map((session, index) =>
          changePassword(session, { currentPassword: password, newPassword: passwords[index]! }, db),
        ),
      ),
    );

    expect(results.map(({ status }) => status).sort()).toEqual(["invalid", "ok"]);
    const winner = results.findIndex(({ status }) => status === "ok");
    expect(await count("sessions")).toBe(1);
    expect((await attempt({ password: passwords[winner] })).status).toBe("ok");
  });
});

describe("a successful check", () => {
  it("removes the failures in the same transaction as its change", async () => {
    const token = await signIn();
    const session = await sessionFor(token);
    const [before] = await query("select password_hash from users");
    await query(`create function refuse() returns trigger language plpgsql
      as $$ begin raise exception 'refused'; end $$`);
    await query(`create trigger refuse before delete on login_failures
      for each row execute function refuse()`);
    try {
      await expect(attempt()).rejects.toThrow("Database query failed");
      await expect(
        changePassword(session, { currentPassword: password, newPassword }, db),
      ).rejects.toThrow("Database query failed");
    } finally {
      await query("drop function refuse() cascade");
    }

    expect(await count("sessions")).toBe(1);
    expect(await query("select password_hash from users")).toEqual([before]);
    expect(await findSession("ui", token, db)).not.toBeNull();
  });
});

describe("settings", () => {
  it("stores the language with the user", async () => {
    const token = await signIn();

    await setUserLocale(await sessionFor(token), "en", db);

    expect((await sessionFor(token)).locale).toBe("en");
  });

  it("stores only a known time zone with the user", async () => {
    const session = await sessionFor(await signIn());
    expect(await getUserTimeZone(session, db)).toBe("Europe/Berlin");

    expect(await setUserTimeZone(session, "pacific/auckland", db)).toBe(true);
    for (const value of ["+01:00", "Mars/Olympus", "", null]) {
      expect(await setUserTimeZone(session, value, db)).toBe(false);
    }

    expect(await getUserTimeZone(session, db)).toBe("Pacific/Auckland");
  });
});

describe("log of rejected attempts", () => {
  const line = (action: string, kind: string) =>
    expect.stringMatching(new RegExp(`^\\d{4}-[\\d-]{5}T[\\d:.]{12}Z Rejected ${action}: ${kind}$`));
  const lines = () => logged.map((args) => args.join(" "));

  // A day apart, so that the limit of one test does not silence the next one.
  let day = 0;
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2100, 0, ++day));
  });

  it("has one line for each failure, and one per window for blocked attempts", async () => {
    await signIn();
    expect(lines()).toEqual([]);
    for (let index = 0; index < 5; index++) await attempt({ password: "not-the-password" });
    for (let index = 0; index < 3; index++) await attempt();

    expect(lines()).toEqual([
      ...Array.from({ length: 5 }, () => line("login", "invalid")),
      line("login", "limited"),
    ]);

    vi.mocked(Date.now).mockReturnValue(Date.UTC(2100, 0, day, 0, 15));
    await attempt();

    expect(lines()).toHaveLength(7);
  });

  it("logs a new block after a successful login", async () => {
    const block = async () => {
      for (let index = 0; index < 6; index++) await attempt({ password: "not-the-password" });
    };
    const limited = () => lines().filter((text) => text.endsWith("limited"));

    await block();
    await query("delete from login_failures");
    await signIn();
    await block();

    expect(limited()).toHaveLength(2);
  });

  it("covers password changes", async () => {
    const session = await sessionFor(await signIn());
    const input = { currentPassword: "not-the-password", newPassword };
    for (let index = 0; index < 7; index++) await changePassword(session, input, db);

    expect(lines()).toEqual([
      ...Array.from({ length: 5 }, () => line("password change", "invalid")),
      line("password change", "limited"),
    ]);
  });
});

describe("secrets", () => {
  it("stay out of logs and errors, also when the database fails", async () => {
    const token = await signIn();
    const session = await sessionFor(token);
    await attempt({ password: "not-the-password" });
    await query("alter table users rename to users_away");
    let errors: Error[];
    try {
      errors = await Promise.all(
        [
          () => attempt(),
          () => findSession("ui", token, db),
          () => changePassword(session, { currentPassword: password, newPassword }, db),
        ].map((run) =>
          run().then(
            () => {
              throw new Error("It did not fail.");
            },
            (error: Error) => error,
          ),
        ),
      );
    } finally {
      await query("alter table users_away rename to users");
    }

    for (const error of errors) {
      expect(error.message).toMatch(/^Database query failed \(\w+\)\.$/);
      expect(error.cause).toBeUndefined();
    }
    const output = `${logged.flat().join("\n")}\n${errors.map((error) => error.stack).join("\n")}`;
    for (const secret of [username, password, newPassword, token, hashOf(token), "$argon2id"]) {
      expect(output).not.toContain(secret);
    }
  });
});

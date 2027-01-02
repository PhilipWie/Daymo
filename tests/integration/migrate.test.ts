import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { verifyPassword } from "@/server/auth/password";
import { MIGRATION_LOCK_ID, migrateDatabase } from "@/server/db/migrate";

import { createTestDatabase, withClient } from "./support/database";
import { snapshot } from "./support/snapshot";

const run = promisify(execFile);
const migrationCount = readdirSync("drizzle").filter((file) => file.endsWith(".sql")).length;

/** The structure, the triggers and the record of applied migrations. */
async function state(url: string) {
  const more = await withClient(url, async (client) => {
    const query = async (text: string) => (await client.query(text)).rows;
    return {
      triggers: await query("select tgname from pg_trigger where not tgisinternal order by 1"),
      applied: await query("select * from drizzle.__drizzle_migrations order by id"),
    };
  });
  return { ...(await snapshot(url)), ...more };
}

const initialUser = {
  DAYMO_USERNAME: "test-user",
  DAYMO_INITIAL_PASSWORD: "initial-password-marker",
};

function runScript(url: string, user: Record<string, string> = initialUser) {
  return run(process.execPath, ["scripts/migrate.ts"], {
    env: { ...process.env, ...user, DATABASE_URL: url },
    timeout: 20_000,
  });
}

describe("migrations", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;

  beforeEach(async () => {
    database = await createTestDatabase();
  });
  afterEach(async () => {
    await database.drop();
  });

  it("creates the schema in an empty database", async () => {
    await migrateDatabase(database.url);

    const result = await state(database.url);
    const tables = new Set(result.columns.map((column) => column.table_name));
    expect([...tables]).toEqual([
      "api_tokens",
      "assistant_settings",
      "audit_log",
      "calendars",
      "converted_dates",
      "data_conversions",
      "event_completions",
      "event_exceptions",
      "events",
      "focus_sessions",
      "login_failures",
      "projects",
      "sessions",
      "tags",
      "task_tags",
      "tasks",
      "time_blocks",
      "users",
    ]);
    expect(result.applied).toHaveLength(migrationCount);
  });

  it("adds events to a database with tasks and history", async () => {
    // The migrations as they were before the events.
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0008_events"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await client.query("insert into tasks (title, position) values ('Water the plants', 1)");
        await client.query(
          `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
           select uuidv7(), 'ui', 'create', 'task', id, to_jsonb(tasks) from tasks`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      const count = async (table: string) =>
        (await client.query(`select 1 from ${table}`)).rowCount;
      expect([await count("tasks"), await count("audit_log"), await count("calendars")]).toEqual([
        1, 1, 1,
      ]);
      await client.query(
        `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
         values (uuidv7(), 'ui', 'create', 'event', uuidv7(), '{}')`,
      );
    });
  });

  it("adds the exceptions of series to a database with events", async () => {
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0010_event_exceptions"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await client.query(
          `insert into events (calendar_id, title, all_day, start_date, end_date)
           select id, 'Holiday', true, '2027-03-01', '2027-03-02' from calendars`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      const found = await client.query("select recurrence_last_day, version from events");
      expect(found.rows).toEqual([{ recurrence_last_day: null, version: 1 }]);
    });
  });

  it("adds completions to a database with events and a series", async () => {
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    // As the version before this one writes: without the new column.
    const write = (client: Client, title: string) =>
      client.query(
        `insert into events (calendar_id, title, all_day, start_date, end_date)
         select id, $1, true, '2027-03-01', '2027-03-01' from calendars returning id`,
        [title],
      );
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0018_event_completions"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await write(client, "Holiday");
        await client.query(
          `update events set recurrence_rule = 'FREQ=WEEKLY' where title = 'Holiday'`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      // The conversion closes the table, which is not what is tested here.
      await client.query("alter table events disable trigger events_converted");
      await write(client, "Trip");
      await client.query(`update events set notes = 'Bags'`);
      const found = await client.query(
        "select title, recurrence_rule, completed_at, version from events order by title",
      );
      expect(found.rows).toEqual([
        { title: "Holiday", recurrence_rule: "FREQ=WEEKLY", completed_at: null, version: 3 },
        { title: "Trip", recurrence_rule: null, completed_at: null, version: 2 },
      ]);
      expect((await client.query("select 1 from event_completions")).rowCount).toBe(0);
    });
  });

  it("adds time blocks to a database with tasks and history", async () => {
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0012_time_blocks"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await client.query("insert into tasks (title, position) values ('Water the plants', 1)");
        await client.query(
          `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
           select uuidv7(), 'ui', 'create', 'task', id, to_jsonb(tasks) from tasks`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      await client.query("alter table time_blocks disable trigger time_blocks_converted");
      const found = await client.query(
        `insert into time_blocks (task_id, starts_at, ends_at)
         select id, '2027-03-01T09:00Z', '2027-03-01T10:00Z' from tasks returning version`,
      );
      expect(found.rows).toEqual([{ version: 1 }]);
      await client.query(
        `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
         values (uuidv7(), 'ui', 'create', 'time_block', uuidv7(), '{}')`,
      );
      expect((await client.query("select 1 from audit_log")).rowCount).toBe(2);
    });
  });

  it("adds focus sessions to a database with tasks, blocks and a user", async () => {
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0014_focus_sessions"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await client.query("insert into users (username, password_hash) values ('demo', 'x')");
        await client.query("insert into tasks (title, position) values ('Water the plants', 1)");
        await client.query(
          `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
           select uuidv7(), 'ui', 'create', 'task', id, to_jsonb(tasks) from tasks`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      const found = await client.query(
        `insert into focus_sessions (task_id, kind, status, planned_seconds, started_at)
         select id, 'focus', 'running', 1500, '2027-03-01T09:00Z' from tasks returning version`,
      );
      expect(found.rows).toEqual([{ version: 1 }]);
      await client.query(
        `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
         values (uuidv7(), 'ui', 'create', 'focus_session', uuidv7(), '{}')`,
      );
      expect((await client.query("select 1 from audit_log")).rowCount).toBe(2);
      const users = await client.query("select focus_minutes from users");
      expect(users.rows).toEqual([{ focus_minutes: 25 }]);
    });
  });

  it("adds API tokens to a database with a user, tasks and history", async () => {
    const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
    try {
      cpSync("drizzle", before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
      content.entries = content.entries.slice(
        0,
        content.entries.findIndex((entry) => entry.tag === "0016_api_tokens"),
      );
      writeFileSync(journal, JSON.stringify(content));
      await withClient(database.url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: before });
        await client.query("insert into users (username, password_hash) values ('demo', 'x')");
        await client.query("insert into tasks (title, position) values ('Water the plants', 1)");
        await client.query(
          `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
           select uuidv7(), 'ui', 'create', 'task', id, to_jsonb(tasks) from tasks`,
        );
      });
    } finally {
      rmSync(before, { recursive: true });
    }

    await migrateDatabase(database.url);

    await withClient(database.url, async (client) => {
      const kept = await client.query(
        `select (select username from users) as username, title, actor
         from tasks join audit_log on entity_id = tasks.id`,
      );
      expect(kept.rows).toEqual([{ username: "demo", title: "Water the plants", actor: "ui" }]);
      const added = await client.query(
        `insert into api_tokens (user_id, name, token_hash, scope)
         select id, 'Agent', 'hash', 'read' from users returning revoked_at`,
      );
      expect(added.rows).toEqual([{ revoked_at: null }]);
    });
  });

  it("changes nothing when run again", async () => {
    await migrateDatabase(database.url);
    const first = await state(database.url);

    await migrateDatabase(database.url);

    expect(await state(database.url)).toEqual(first);
  });

  it("applies each migration once when two runs start at once", async () => {
    await Promise.all([runScript(database.url), runScript(database.url)]);

    expect((await state(database.url)).applied).toHaveLength(migrationCount);
    const users = await withClient(database.url, (client) => client.query("select 1 from users"));
    expect(users.rowCount).toBe(1);
  });

  it("creates the user once and ignores the variables afterwards", async () => {
    const read = () =>
      withClient(database.url, async (client) =>
        (await client.query("select username, password_hash, updated_at from users")).rows,
      );
    const first = await runScript(database.url);
    const created = await read();

    expect(first.stdout).toContain("Initial user created.");
    expect(created).toHaveLength(1);
    expect(created[0].password_hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(await verifyPassword(initialUser.DAYMO_INITIAL_PASSWORD, created[0].password_hash)).toBe(
      true,
    );
    expect(JSON.stringify(created)).not.toContain(initialUser.DAYMO_INITIAL_PASSWORD);
    expect(`${first.stdout}${first.stderr}`).not.toContain(initialUser.DAYMO_INITIAL_PASSWORD);
    expect(`${first.stdout}${first.stderr}`).not.toContain(initialUser.DAYMO_USERNAME);

    for (const user of [
      { DAYMO_USERNAME: "other", DAYMO_INITIAL_PASSWORD: "another-password-1" },
      { DAYMO_USERNAME: "", DAYMO_INITIAL_PASSWORD: "" },
      { DAYMO_USERNAME: "", DAYMO_INITIAL_PASSWORD: "short" },
    ]) {
      const again = await runScript(database.url, user);
      expect(again.stdout).not.toContain("Initial user created.");
    }
    expect(await read()).toEqual(created);
  });

  it.each([
    ["no password", "test-user", "", "DAYMO_INITIAL_PASSWORD is not set"],
    ["no username", "", "initial-password-marker", "DAYMO_USERNAME is not set"],
    ["a short password", "test-user", "short-marke", "must have 12 to 128 characters"],
    ["a long password", "test-user", "x".repeat(129), "must have 12 to 128 characters"],
    ["a blank username", "   ", "initial-password-marker", "DAYMO_USERNAME must have"],
  ])("fails with %s and names no value", async (_, username, password, message) => {
    const failure = await runScript(database.url, {
      DAYMO_USERNAME: username,
      DAYMO_INITIAL_PASSWORD: password,
    }).then(
      () => null,
      (error: { code: number; stdout: string; stderr: string }) => error,
    );

    expect(failure?.code).toBe(1);
    expect(failure?.stderr).toContain(message);
    const output = `${failure?.stdout}${failure?.stderr}`;
    if (password) expect(output).not.toContain(password);
    if (username.trim()) expect(output).not.toContain(username);
    const users = await withClient(database.url, (client) => client.query("select 1 from users"));
    expect(users.rowCount).toBe(0);
  });

  it("waits while another run holds the lock", async () => {
    const holder = new Client({ connectionString: database.url });
    await holder.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
      const pending = migrateDatabase(database.url);

      await expect
        .poll(async () => {
          // pg_locks lists the whole server, and other test files wait for such locks too.
          const waiting = await holder.query(
            `select 1 from pg_locks where locktype = 'advisory' and not granted
             and database = (select oid from pg_database where datname = current_database())`,
          );
          return waiting.rowCount;
        })
        .toBe(1);
      const before = await holder.query("select to_regclass('public.users') as users");
      expect(before.rows[0].users).toBeNull();

      await holder.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
      await pending;
    } finally {
      await holder.end();
    }
    expect((await state(database.url)).applied).toHaveLength(migrationCount);
  });

  it("closes its connection", async () => {
    await migrateDatabase(database.url);

    await expect
      .poll(() =>
        withClient(database.url, async (client) => {
          const others = await client.query(
            `select 1 from pg_stat_activity
             where datname = current_database() and pid <> pg_backend_pid()`,
          );
          return others.rowCount;
        }),
      )
      .toBe(0);
  });

  it("exits non-zero on failure without printing the connection string", async () => {
    const url = new URL(database.url);
    url.password = "wrong-password-marker";
    url.pathname = "/daymo_no_such_database";

    const failure = await runScript(url.href).then(
      () => null,
      (error: { code: number; stdout: string; stderr: string }) => error,
    );

    expect(failure?.code).toBe(1);
    expect(failure?.stderr).toContain("Migration failed.");
    const output = `${failure?.stdout}${failure?.stderr}`;
    expect(output).not.toContain("wrong-password-marker");
    expect(output).not.toContain(url.host);
  });
});

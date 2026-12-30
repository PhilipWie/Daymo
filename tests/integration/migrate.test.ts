import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { promisify } from "node:util";

import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MIGRATION_LOCK_ID, migrateDatabase } from "@/server/db/migrate";

import { createTestDatabase, withClient } from "./support/database";

const run = promisify(execFile);
const migrationCount = readdirSync("drizzle").filter((file) => file.endsWith(".sql")).length;

/** Everything a migration can change, and the record of applied migrations. */
function snapshot(url: string) {
  return withClient(url, async (client) => {
    const query = async (text: string) => (await client.query(text)).rows;
    return {
      columns: await query(
        `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns where table_schema = 'public' order by 1, 2`,
      ),
      constraints: await query(
        `select conname, pg_get_constraintdef(oid) from pg_constraint
         where connamespace = 'public'::regnamespace order by 1`,
      ),
      indexes: await query(
        "select indexname, indexdef from pg_indexes where schemaname = 'public' order by 1",
      ),
      triggers: await query("select tgname from pg_trigger where not tgisinternal order by 1"),
      applied: await query("select * from drizzle.__drizzle_migrations order by id"),
    };
  });
}

function runScript(url: string) {
  return run(process.execPath, ["scripts/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: url },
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

    const result = await snapshot(database.url);
    const tables = new Set(result.columns.map((column) => column.table_name));
    expect([...tables]).toEqual(["sessions", "users"]);
    expect(result.applied).toHaveLength(migrationCount);
  });

  it("changes nothing when run again", async () => {
    await migrateDatabase(database.url);
    const first = await snapshot(database.url);

    await migrateDatabase(database.url);

    expect(await snapshot(database.url)).toEqual(first);
  });

  it("applies each migration once when two runs start at once", async () => {
    await Promise.all([runScript(database.url), runScript(database.url)]);

    expect((await snapshot(database.url)).applied).toHaveLength(migrationCount);
  });

  it("waits while another run holds the lock", async () => {
    const holder = new Client({ connectionString: database.url });
    await holder.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
      const pending = migrateDatabase(database.url);

      await expect
        .poll(async () => {
          const waiting = await holder.query(
            "select 1 from pg_locks where locktype = 'advisory' and not granted",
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
    expect((await snapshot(database.url)).applied).toHaveLength(migrationCount);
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

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrateDatabase } from "@/server/db/migrate";

import { createTestDatabase, withClient } from "./support/database";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
});
afterAll(async () => {
  await database?.drop();
});

// Bits of `pg_trigger.tgtype`.
const ROW = 1;
const BEFORE = 2;
const UPDATE = 16;

/** Each table with `updated_at`, and whether a trigger keeps that column current. */
function updatedAtTables() {
  return withClient(database.url, async (client) => {
    const result = await client.query<{ table: string; covered: boolean }>(
      `select c.relname as table, exists (
         select 1 from pg_trigger t
         where t.tgrelid = c.oid
           and t.tgfoid = to_regproc('public.set_updated_at')
           and t.tgtype & $1 = $1
           and t.tgenabled <> 'D'
           -- Neither limited to some columns nor to some rows.
           and cardinality(t.tgattr::int2[]) = 0
           and t.tgqual is null
       ) as covered
       from pg_class c
       join pg_attribute a on a.attrelid = c.oid and a.attname = 'updated_at'
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
         and not a.attisdropped
       order by 1`,
      [ROW | BEFORE | UPDATE],
    );
    return result.rows;
  });
}

const uncovered = async () =>
  (await updatedAtTables()).filter((row) => !row.covered).map((row) => row.table);

describe("updated_at triggers", () => {
  it("exist on every table with an updated_at column", async () => {
    expect(await updatedAtTables()).not.toEqual([]);
    expect(await uncovered()).toEqual([]);
  });

  it("count up the version on every table that has one", async () => {
    const tables = await withClient(database.url, async (client) => {
      // `tgargs` holds the arguments of the trigger, each ended by a null byte.
      const result = await client.query(
        `select c.relname as table, exists (
           select 1 from pg_trigger t
           where t.tgrelid = c.oid and t.tgargs = 'versioned\\000'::bytea
         ) as counted
         from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'version'
         where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
         order by 1`,
      );
      return result.rows;
    });

    expect(tables).toEqual(
      ["events", "focus_sessions", "projects", "tags", "tasks", "time_blocks"].map((table) => ({ table, counted: true })),
    );
  });

  it("are reported as missing for a table without one", async () => {
    await withClient(database.url, (client) =>
      client.query("create table without_trigger (updated_at timestamptz)"),
    );

    expect(await uncovered()).toEqual(["without_trigger"]);
  });
});

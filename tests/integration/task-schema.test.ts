// The constraints that hold even for writes that bypass the services.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrateDatabase } from "@/server/db/migrate";

import { createTestDatabase, withClient } from "./support/database";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let folder: string;
const query = (text: string) =>
  withClient(database.url, async (client) => (await client.query(text)).rows);

// An installation of milestone 1 with its user, then the upgrade.
beforeAll(async () => {
  database = await createTestDatabase();
  folder = await mkdtemp(join(tmpdir(), "daymo-migrations-"));
  await cp("drizzle", folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  journal.entries = journal.entries.slice(0, 3);
  await writeFile(journalPath, JSON.stringify(journal));

  await withClient(database.url, (client) =>
    migrate(drizzle(client), { migrationsFolder: folder }),
  );
  await query("insert into users (username, password_hash) values ('demo', 'placeholder')");
});
afterAll(async () => {
  await database?.drop();
  if (folder) await rm(folder, { recursive: true });
});

describe("upgrading an existing installation", () => {
  it("keeps the user and adds the tables", async () => {
    const before = await query("select * from users");
    expect(await query("select to_regclass('public.tasks') as tasks")).toEqual([{ tasks: null }]);

    await migrateDatabase(database.url);

    expect(await query("select * from users")).toEqual(before);
    expect(await query("select count(*)::int as count from tasks")).toEqual([{ count: 0 }]);
    // The changed trigger function still works for tables without a version.
    await query("update users set locale = 'en'");
    const [user] = await query("select updated_at > created_at as moved from users");
    expect(user.moved).toBe(true);
  });
});

describe("constraints", () => {
  const task = (columns: string, values: string) =>
    query(`insert into tasks (title, position, ${columns}) values ('t', 1, ${values})`);

  it.each([
    ["status", "'done'", "tasks_status_check"],
    ["status", "'completed'", "tasks_completed_at_check"],
    ["completed_at", "now()", "tasks_completed_at_check"],
    ["due_time", "'10:00'", "tasks_due_time_check"],
    ["estimate_minutes", "0", "tasks_estimate_minutes_check"],
    ["trashed_with", "uuidv7()", "tasks_trashed_with_check"],
  ])("reject %s = %s", async (column, value, constraint) => {
    await expect(task(column, value)).rejects.toMatchObject({ constraint });
  });

  it("reject unknown priorities, blank names and odd colours", async () => {
    await expect(task("priority", "'urgent'")).rejects.toMatchObject({ code: "22P02" });
    await expect(query("insert into tags (name) values (' ')")).rejects.toMatchObject({
      constraint: "tags_name_check",
    });
    await expect(
      query("insert into projects (name, color, position) values ('p', 'red', 1)"),
    ).rejects.toMatchObject({ constraint: "projects_color_check" });
  });

  it("counts the version up, whatever the update says", async () => {
    await query("insert into tags (name) values ('versioned')");

    await query("update tags set version = 41 where name = 'versioned'");

    expect(await query("select version from tags where name = 'versioned'")).toEqual([
      { version: 2 },
    ]);
  });
});

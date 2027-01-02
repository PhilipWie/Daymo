// The constraints that hold even for writes that bypass the services.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { undoChange } from "@/server/services/undo";

import { createTestDatabase, withClient } from "./support/database";
import { ui } from "./support/authors";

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

describe("upgrading with existing tasks", () => {
  it("adds recurrence and leaves the tasks as they are", async () => {
    const old = await createTestDatabase();
    const earlier = await mkdtemp(join(tmpdir(), "daymo-migrations-"));
    try {
      await cp("drizzle", earlier, { recursive: true });
      const journalPath = join(earlier, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8"));
      journal.entries = journal.entries.slice(0, 5);
      await writeFile(journalPath, JSON.stringify(journal));
      const rows = (text: string) =>
        withClient(old.url, async (client) => (await client.query(text)).rows);
      await withClient(old.url, (client) =>
        migrate(drizzle(client), { migrationsFolder: earlier }),
      );
      await rows(`
        with parent as (
          insert into tasks (title, position, due_date, due_time)
          values ('Water the plants', 1, '2027-03-01', '08:00') returning id
        )
        insert into tasks (title, position, parent_id) select 'Fill the can', 1, id from parent`);
      const before = await rows("select * from tasks order by id");

      await migrateDatabase(old.url);

      expect(await rows("select * from tasks order by id")).toEqual(
        before.map((task) => ({
          ...task,
          recurrence_rule: null,
          recurrence_start: null,
          previous_id: null,
          last_date: null,
          skipped_dates: [],
          done_before: null,
          series_id: null,
          occurrence_date: null,
          // Added by the search, computed from what the task has.
          search_text: expect.any(String),
        })),
      );
    } finally {
      await old.drop();
      await rm(earlier, { recursive: true });
    }
  });
});

describe("upgrading with an existing history", () => {
  it("keeps it, and its changes can be undone", async () => {
    const old = await createTestDatabase();
    const earlier = await mkdtemp(join(tmpdir(), "daymo-migrations-"));
    try {
      await cp("drizzle", earlier, { recursive: true });
      const journalPath = join(earlier, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8"));
      // Before the column for undoing.
      journal.entries = journal.entries.slice(0, 6);
      await writeFile(journalPath, JSON.stringify(journal));
      const rows = (text: string) =>
        withClient(old.url, async (client) => (await client.query(text)).rows);
      await withClient(old.url, (client) =>
        migrate(drizzle(client), { migrationsFolder: earlier }),
      );
      await rows(`
        with made as (
          insert into tasks (title, position) values ('Water the plants', 1) returning *
        )
        insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
        select '0198a000-0000-7000-8000-000000000001', 'ui', 'create', 'task', id,
          jsonb_build_object('id', id, 'title', title, 'notes', '', 'status', 'open',
            'priority', 'none', 'position', '1', 'tagIds', '[]'::jsonb)
        from made`);
      const before = await rows("select * from audit_log");

      await migrateDatabase(old.url);

      expect(await rows("select * from audit_log")).toEqual(
        before.map((row) => ({ ...row, undo_of: null })),
      );
      expect(await rows("select search_text from tasks")).toEqual([
        { search_text: "water the plants " },
      ]);
      const pool = new Pool({ connectionString: old.url });
      try {
        const db = drizzle(pool, { schema, casing: "snake_case" });
        const change = "0198a000-0000-7000-8000-000000000001";
        expect(await undoChange(ui, change, db)).toMatchObject({ status: "ok" });
      } finally {
        await pool.end();
      }
    } finally {
      await old.drop();
      await rm(earlier, { recursive: true });
    }
  });
});

describe("upgrading with repeating tasks", () => {
  it.each([
    ["before the history", 6],
    ["with the history", 7],
  ])("adds the search text and leaves all else as it is, %s", async (_, applied) => {
    const old = await createTestDatabase();
    const earlier = await mkdtemp(join(tmpdir(), "daymo-migrations-"));
    try {
      await cp("drizzle", earlier, { recursive: true });
      const journalPath = join(earlier, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8"));
      // Everything before the search.
      journal.entries = journal.entries.slice(0, applied);
      await writeFile(journalPath, JSON.stringify(journal));
      const rows = (text: string) =>
        withClient(old.url, async (client) => (await client.query(text)).rows);
      await withClient(old.url, (client) =>
        migrate(drizzle(client), { migrationsFolder: earlier }),
      );
      await rows(`
        with done as (
          insert into tasks (title, notes, position, status, completed_at, due_date,
            recurrence_rule, recurrence_start)
          values ('Straße fegen', 'Äußerst gründlich', 1, 'completed', now(), '2027-03-01',
            'FREQ=WEEKLY', '2027-02-01')
          returning id
        )
        insert into tasks (title, position, due_date, recurrence_rule, recurrence_start,
          previous_id)
        select 'Straße fegen', 1, '2027-03-08', 'FREQ=WEEKLY', '2027-02-01', id from done`);
      await rows(`
        insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
        select '0198a000-0000-7000-8000-000000000002', 'ui', 'create', 'task', id,
          jsonb_build_object('id', id, 'title', title)
        from tasks`);
      const before = await rows("select * from tasks order by id");
      const log = await rows("select * from audit_log order by seq");

      await migrateDatabase(old.url);

      expect(await rows("select * from audit_log order by seq")).toEqual(
        log.map((entry) => ({ ...entry, undo_of: entry.undo_of ?? null })),
      );
      // The conversion of the chain only writes what a series is, which counts as
      // a change of each row.
      const after = await rows("select * from tasks order by id");
      const added = {
        version: 2,
        updated_at: expect.any(Date),
        search_text: expect.any(String),
        last_date: null,
        skipped_dates: [],
        done_before: null,
      };
      expect(after).toEqual(
        before.map((task) => ({
          ...task,
          ...added,
          occurrence_date: task.status === "completed" ? expect.anything() : null,
          series_id: task.status === "completed" ? expect.any(String) : null,
          recurrence_rule: task.status === "completed" ? null : "FREQ=WEEKLY",
          recurrence_start: task.status === "completed" ? null : expect.anything(),
        })),
      );
      expect(after.map((task) => task.search_text).sort()).toEqual([
        "strasse fegen ",
        "strasse fegen äusserst gründlich",
      ]);
    } finally {
      await old.drop();
      await rm(earlier, { recursive: true });
    }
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

  it.each([
    ["recurrence_rule, due_date", "'FREQ=DAILY', '2027-01-01'", "tasks_recurrence_start_check"],
    ["recurrence_start", "'2027-01-01'", "tasks_recurrence_start_check"],
    [
      "recurrence_rule, recurrence_start",
      "'FREQ=DAILY', '2027-01-01'",
      "tasks_recurrence_due_date_check",
    ],
  ])("reject %s = %s", async (columns, values, constraint) => {
    await expect(task(columns, values)).rejects.toMatchObject({ constraint });
  });

  it("allow a rule only for a top-level task and one next occurrence", async () => {
    const [parent] = await query("insert into tasks (title, position) values ('t', 1) returning id");
    const repeating = "recurrence_rule, recurrence_start, due_date";
    const rule = "'FREQ=DAILY', '2027-01-01', '2027-01-01'";

    await expect(
      task(`parent_id, ${repeating}`, `'${parent.id}', ${rule}`),
    ).rejects.toMatchObject({ constraint: "tasks_recurrence_top_level_check" });
    await task("previous_id", `'${parent.id}'`);
    await expect(task("previous_id", `'${parent.id}'`)).rejects.toMatchObject({
      constraint: "tasks_previous_id_unique",
    });
    await expect(query("update tasks set previous_id = id")).rejects.toMatchObject({
      code: expect.stringMatching(/^23/),
    });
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

// The time limits of the connections of the app, against a real database.
import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getDb, type Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import { withoutQueryDetails } from "@/server/services/query-error";
import { createTask } from "@/server/services/tasks";

import { createTestDatabase, withClient } from "./support/database";
import { ui } from "./support/authors";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  vi.stubEnv("DATABASE_URL", database.url);
  db = getDb();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.$client.end();
  await database?.drop();
});
beforeEach(async () => {
  await db.$client.query("truncate focus_sessions, time_blocks, audit_log, task_tags, tags, tasks, projects");
});

/** Runs `run` while another connection holds what `lock` takes. */
async function whileLocked<T>(lock: string, run: () => Promise<T>): Promise<T> {
  const holder = new Client({ connectionString: database.url });
  await holder.connect();
  try {
    await holder.query("begin");
    await holder.query(lock);
    return await run();
  } finally {
    // Ending the session releases the lock.
    await holder.end();
  }
}

const rows = async () => {
  const counted = await db.$client.query<{ tasks: number; audit: number }>(
    "select (select count(*) from tasks)::int as tasks, (select count(*) from audit_log)::int as audit",
  );
  return counted.rows[0];
};

describe("a connection of the app", () => {
  it("limits lock waits, idle transactions and statements", async () => {
    const shown = await db.$client.query(
      `select current_setting('lock_timeout') as lock,
         current_setting('idle_in_transaction_session_timeout') as idle,
         current_setting('statement_timeout') as statement`,
    );
    expect(shown.rows).toEqual([{ lock: "5s", idle: "30s", statement: "30s" }]);
  });

  it("leaves other connections without the limits", async () => {
    const shown = await withClient(database.url, (client) =>
      client.query(
        `select current_setting('lock_timeout') as lock,
           current_setting('idle_in_transaction_session_timeout') as idle,
           current_setting('statement_timeout') as statement`,
      ),
    );
    expect(shown.rows).toEqual([{ lock: "0", idle: "0", statement: "0" }]);
  });

  it.each([
    // The lock by which changes take turns, taken before anything is written.
    ["the turn of another change", "select pg_advisory_xact_lock(3270003)"],
    // Waited for after the task is written.
    ["the history", "lock table audit_log in exclusive mode"],
  ])("fails a change that waits too long for %s, and writes nothing", async (_name, lock) => {
    const change = () => createTask(ui, { title: "Secret title" }, db);

    const error = await whileLocked(lock, () =>
      change().then(
        () => {
          throw new Error("Expected an error");
        },
        (failure: Error) => failure,
      ),
    );

    expect(error.message).toBe("Database query failed (55P03).");
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error) + error.stack).not.toContain("Secret");
    expect(await rows()).toEqual({ tasks: 0, audit: 0 });
    await expect(change()).resolves.toMatchObject({ status: "ok" });
    expect(await rows()).toEqual({ tasks: 1, audit: 1 });
  });

  it("ends a statement that runs too long, without its content", async () => {
    const run = withoutQueryDetails(() =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout = 100`);
        await tx.execute(sql`select pg_sleep(1), ${"Secret title"}::text`);
      }),
    );

    const error = await run.then(
      () => {
        throw new Error("Expected an error");
      },
      (failure: Error) => failure,
    );

    expect(error.message).toBe("Database query failed (57014).");
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error) + error.stack).not.toContain("Secret");
  });

  it("survives that the database ends an idle transaction, and logs only the code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = db.transaction(async (tx) => {
      await tx.execute(sql`set local idle_in_transaction_session_timeout = 100`);
      await tx.execute(sql`insert into projects (name, color, position) values ('Lost', '#000000', 1)`);
      await sleep(500);
      await tx.execute(sql`select 1`);
    });

    await expect(run).rejects.toThrow();
    await expect(db.$client.query("select count(*)::int as n from projects")).resolves.toMatchObject(
      { rows: [{ n: 0 }] },
    );
    expect(log.mock.calls).toContainEqual(["Database connection lost while in use (25P03)."]);
    expect(String(log.mock.calls)).not.toContain("terminating");
    log.mockRestore();
  });
});

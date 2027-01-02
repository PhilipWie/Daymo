import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";

import { createTestDatabase } from "./database";

/** A migrated database of its own, with a pool for the services. */
export async function openServiceDatabase() {
  const database = await createTestDatabase();
  await migrateDatabase(database.url);
  const pool = new Pool({ connectionString: database.url });
  // Dropping the database may end an idle connection first.
  pool.on("error", () => {});
  const db: Database = drizzle(pool, { schema, casing: "snake_case" });

  return {
    db,
    pool,
    clear: () => pool.query("truncate focus_sessions, time_blocks, audit_log, task_tags, tags, tasks, projects, events, event_exceptions, event_completions"),
    close: async () => {
      await pool.end();
      await database.drop();
    },
  };
}

/** The value of a result that must be `ok`. */
export function value<T>(result: { status: "ok"; value: T } | { status: string }): T {
  if (result.status !== "ok") throw new Error(`Expected ok, got ${JSON.stringify(result)}`);
  return (result as { value: T }).value;
}

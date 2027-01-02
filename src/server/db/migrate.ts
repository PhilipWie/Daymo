import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

import { convertData } from "./convert.ts";

const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

// Arbitrary, but it must stay the same across releases.
export const MIGRATION_LOCK_ID = 3_270_001;

/**
 * Applies all pending migrations, then converts data that needs it. An advisory
 * lock makes concurrent runs wait for each other. The lock belongs to the
 * connection, so closing it releases the lock.
 */
export async function migrateDatabase(connectionString: string): Promise<void> {
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  // A lost connection also rejects the running query, which reports the failure.
  client.on("error", () => {});
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder });
    await convertData(client);
  } finally {
    await client.end();
  }
}

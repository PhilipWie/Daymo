import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { parseEnv } from "../env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

// Kept on `globalThis`, so that hot reloads in development reuse one pool.
const globalForDb = globalThis as typeof globalThis & { daymoDb?: Database };

function createDatabase(): Database {
  const pool = new Pool({
    connectionString: parseEnv().DATABASE_URL,
    connectionTimeoutMillis: 10_000,
  });
  // Without a listener, an error on an idle connection ends the process.
  pool.on("error", (error) => console.error(`Database connection error: ${error.message}`));
  return drizzle(pool, { schema, casing: "snake_case" });
}

/** The shared database client. It is created on first use, so builds need no environment. */
export function getDb(): Database {
  return (globalForDb.daymoDb ??= createDatabase());
}

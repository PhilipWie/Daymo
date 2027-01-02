import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { parseEnv } from "../env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema> & { $client: Pool };

/**
 * How long a statement of the app waits for a lock. It applies to each wait, not
 * to a whole change. Below the time after which the browser stops waiting
 * (`SEND_TIMEOUT`), so that a blocked change normally fails before that. One that
 * takes longer all the same is handled by the browser as a late answer.
 */
export const LOCK_TIMEOUT_MS = 5_000;
/**
 * After this long without a statement inside a transaction, the database ends
 * the session, which releases its locks. Shorter than the time the browser keeps
 * a request open (`ABORT_AFTER`).
 */
export const IDLE_IN_TRANSACTION_TIMEOUT_MS = 30_000;
/**
 * How long one statement of the app may run. Changes take turns, so one that
 * hangs would hold up all others.
 */
export const STATEMENT_TIMEOUT_MS = 30_000;

// Kept on `globalThis`, so that hot reloads in development reuse one pool.
const globalForDb = globalThis as typeof globalThis & { daymoDb?: Database };

function createDatabase(): Database {
  const pool = new Pool({
    connectionString: parseEnv().DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    // Only for the app: migrations open their own connection.
    lock_timeout: LOCK_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
  });
  // Without a listener, an error on an idle connection ends the process.
  pool.on("error", (error) => console.error(`Database connection error: ${error.message}`));
  // The same for a connection in use, which the pool does not watch. Only the
  // code: 25P03 is a transaction that was idle for too long.
  const lostInUse = (error: Error & { code?: string }) =>
    console.error(`Database connection lost while in use (${error.code ?? "no code"}).`);
  pool.on("acquire", (client) => client.on("error", lostInUse));
  pool.on("release", (_error, client) => client.removeListener("error", lostInUse));
  return drizzle(pool, { schema, casing: "snake_case" });
}

/** The shared database client. It is created on first use, so builds need no environment. */
export function getDb(): Database {
  return (globalForDb.daymoDb ??= createDatabase());
}

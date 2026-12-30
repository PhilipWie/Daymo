import { Client } from "pg";

import { parseEnv } from "../env";

const TIMEOUT_MS = 2_000;

let pending: Promise<boolean> | undefined;

/**
 * Whether the database answers a query. Callers that arrive while a check is
 * running share its result, so a hanging database never has more than one
 * health check connection waiting for it.
 */
export function isDatabaseReachable(): Promise<boolean> {
  pending ??= queryDatabase().finally(() => {
    pending = undefined;
  });
  return pending;
}

// Its own short-lived connection, not the shared pool: the timeouts are much
// shorter, and a full pool must not look like an unreachable database.
async function queryDatabase(): Promise<boolean> {
  let client: Client | undefined;
  try {
    client = new Client({
      connectionString: parseEnv().DATABASE_URL,
      connectionTimeoutMillis: TIMEOUT_MS,
      query_timeout: TIMEOUT_MS,
      statement_timeout: TIMEOUT_MS,
    });
    // A lost connection also rejects the running query, which reports the failure.
    client.on("error", () => {});
    await client.connect();
    await client.query("select 1");
    return true;
  } catch (error) {
    // Only the code. Messages can contain the host, the user or the database name.
    const code = (error as { code?: unknown }).code;
    console.error(
      `Health check failed: the database is unreachable (${typeof code === "string" ? code : "no code"}).`,
    );
    return false;
  } finally {
    // Not awaited: closing a broken connection must not delay the answer.
    client?.end().catch(() => {});
  }
}

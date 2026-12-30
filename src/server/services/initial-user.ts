// Run by the migration script in plain Node.js, so relative imports need `.ts`.
// It uses `pg` directly: errors of the ORM contain the query parameters.
import { Client } from "pg";

import { hashPassword } from "../auth/password.ts";
import { parseInitialUserEnv } from "../env.ts";

import type { Actor } from "./actor.ts";

/**
 * Creates the user from `DAYMO_USERNAME` and `DAYMO_INITIAL_PASSWORD`, only if
 * there is none. Otherwise both are ignored. Returns whether it created one.
 */
export async function createInitialUser(
  _actor: Actor,
  connectionString: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  // A lost connection also rejects the running query, which reports the failure.
  client.on("error", () => {});
  await client.connect();
  try {
    if ((await client.query("select 1 from users")).rowCount) return false;

    const { DAYMO_USERNAME, DAYMO_INITIAL_PASSWORD } = parseInitialUserEnv(env);
    // A parallel run may have created the user since the check above.
    const inserted = await client.query(
      "insert into users (username, password_hash) values ($1, $2) on conflict (singleton) do nothing",
      [DAYMO_USERNAME, await hashPassword(DAYMO_INITIAL_PASSWORD)],
    );
    return inserted.rowCount === 1;
  } finally {
    await client.end();
  }
}

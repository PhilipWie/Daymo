// Run by Node.js directly (`pnpm db:migrate`), so relative imports need `.ts`.
import { migrateDatabase } from "../src/server/db/migrate.ts";
import { parseEnv } from "../src/server/env.ts";
import { createInitialUser } from "../src/server/services/initial-user.ts";

/** The messages of an error and its causes. They never contain the connection string. */
function describe(error: unknown): string {
  if (error instanceof AggregateError) return error.errors.map(describe).join("; ");
  if (!(error instanceof Error)) return String(error);
  return error.cause ? `${error.message}: ${describe(error.cause)}` : error.message;
}

try {
  const { DATABASE_URL } = parseEnv();
  await migrateDatabase(DATABASE_URL);
  console.log("Migrations applied.");
  if (await createInitialUser("system", DATABASE_URL)) console.log("Initial user created.");
} catch (error) {
  console.error(`Migration failed. ${describe(error)}`);
  process.exitCode = 1;
}

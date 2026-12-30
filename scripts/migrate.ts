// Run by Node.js directly (`pnpm db:migrate`), so relative imports need `.ts`.
import { migrateDatabase } from "../src/server/db/migrate.ts";
import { parseEnv } from "../src/server/env.ts";

/** The messages of an error and its causes. They never contain the connection string. */
function describe(error: unknown): string {
  if (error instanceof AggregateError) return error.errors.map(describe).join("; ");
  if (!(error instanceof Error)) return String(error);
  return error.cause ? `${error.message}: ${describe(error.cause)}` : error.message;
}

try {
  await migrateDatabase(parseEnv().DATABASE_URL);
  console.log("Migrations applied.");
} catch (error) {
  console.error(`Migration failed. ${describe(error)}`);
  process.exitCode = 1;
}

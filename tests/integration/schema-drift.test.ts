import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";

import { createTestDatabase, withClient } from "./support/database";
import { snapshot } from "./support/snapshot";

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

let migrated: TestDatabase;
let declared: TestDatabase;

/**
 * Creates the tables straight from `schema.ts`. `drizzle-kit export` is not used,
 * because it ignores the `casing` setting.
 */
async function createFromSchema(url: string) {
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema, undefined, undefined, "snake_case"),
  );
  await withClient(url, async (client) => {
    for (const statement of statements) await client.query(statement);
  });
}

beforeAll(async () => {
  migrated = await createTestDatabase();
  declared = await createTestDatabase();
  await migrateDatabase(migrated.url);
  await createFromSchema(declared.url);
});
afterAll(async () => {
  await migrated?.drop();
  await declared?.drop();
});

describe("committed migrations", () => {
  it("create the same columns, constraints and indexes as schema.ts", async () => {
    expect(await snapshot(migrated.url)).toEqual(await snapshot(declared.url));
  });
});

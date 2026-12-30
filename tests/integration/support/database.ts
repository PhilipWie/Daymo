import { randomBytes } from "node:crypto";

import { Client, escapeIdentifier } from "pg";

/** The server for tests, from the environment or from `.env`. */
export function testServerUrl(): string {
  try {
    // Variables that are already set take precedence over the file.
    process.loadEnvFile(".env");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set. See the setup steps in README.md.");
  }
  return url;
}

export async function withClient<T>(
  connectionString: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates an empty database with a random name. `drop` removes exactly this one.
 * If creating it fails, there is nothing to drop.
 */
export async function createTestDatabase() {
  const server = testServerUrl();
  const name = `daymo_test_${randomBytes(8).toString("hex")}`;
  await withClient(server, (client) => client.query(`create database ${escapeIdentifier(name)}`));

  const url = new URL(server);
  url.pathname = `/${name}`;

  return {
    url: url.href,
    drop: () =>
      withClient(server, async (client) => {
        await client.query(`drop database ${escapeIdentifier(name)} with (force)`);
      }),
  };
}

import { testServerUrl, withClient } from "./database";

// Fail the whole run with one clear message, instead of skipping tests.
export default async function setup() {
  const url = testServerUrl();
  try {
    await withClient(url, (client) => client.query("select 1"));
  } catch (error) {
    const reason = error instanceof Error ? error.message || error.name : String(error);
    throw new Error(
      `Integration tests cannot reach PostgreSQL at TEST_DATABASE_URL (${reason}). ` +
        "Start it with `docker compose --env-file .env -f docker/compose.dev.yaml up -d --wait`.",
    );
  }
}

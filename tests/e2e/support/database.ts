// The temporary database of this run. It is dropped afterwards.
import { randomBytes } from "node:crypto";

import { testServerUrl, withClient } from "../../integration/support/database";

// Playwright loads the config again in each worker, which inherits the variable.
export const databaseName = (process.env.E2E_DATABASE_NAME ??=
  `daymo_test_${randomBytes(8).toString("hex")}`);

export function databaseUrl(): string {
  const url = new URL(testServerUrl());
  url.pathname = `/${databaseName}`;
  return url.href;
}

export const query = (text: string) =>
  withClient(databaseUrl(), async (client) => (await client.query(text)).rows);

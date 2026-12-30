import { spawnSync } from "node:child_process";

import { expect, test } from "@playwright/test";

// Uses the production build that the web server has just created.
test("startup fails without DATABASE_URL", () => {
  const result = spawnSync(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "0"],
    {
      // Empty instead of removed, so that Next.js does not fill it in from `.env`.
      env: { ...process.env, DATABASE_URL: "", NEXT_TELEMETRY_DISABLED: "1" },
      encoding: "utf8",
      timeout: 20_000,
    },
  );

  // A server that keeps running is killed by the timeout and has no exit code.
  expect(result.status).toBeGreaterThan(0);
  expect(result.stderr).toContain("Invalid environment: DATABASE_URL is not set.");
});

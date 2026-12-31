import { defineConfig, devices } from "@playwright/test";

import { parsePort } from "./src/lib/port";
import { databaseUrl } from "./tests/e2e/support/database";
import { storageState } from "./tests/e2e/support/login";

const port = parsePort(process.env.E2E_PORT, 3100);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  // Creates and migrates a database for this run, and drops it afterwards.
  globalSetup: "./tests/e2e/support/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // All tests share one user and one database, and some empty the lists.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    // Logs in once. The others reuse the session.
    { name: "login", testMatch: "login.setup.ts", use: { ...devices["Desktop Chrome"] } },
    {
      name: "desktop",
      dependencies: ["login"],
      testIgnore: "layout.spec.ts",
      use: { ...devices["Desktop Chrome"], storageState },
    },
    // Only the tests that are tagged for it, where the layout differs.
    {
      name: "phone",
      dependencies: ["login"],
      grep: /@phone/,
      use: { ...devices["Pixel 7"], storageState },
    },
  ],
  webServer: {
    // Build first, so the tests never run against a stale build.
    command: "pnpm build && pnpm start",
    env: { PORT: String(port), DATABASE_URL: databaseUrl() },
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

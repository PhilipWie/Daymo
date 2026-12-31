import { defineConfig, devices } from "@playwright/test";

import { parsePort } from "./src/lib/port";
import { databaseUrl } from "./tests/e2e/support/database";
import { storageState } from "./tests/e2e/support/login";

const port = parsePort(process.env.E2E_PORT, 3100);
const baseURL = `http://127.0.0.1:${port}`;

// These need their own setup, not the shared login.
const apart = [
  "startup.spec.ts",
  "logged-out.spec.ts",
  "account.spec.ts",
  "language.spec.ts",
  "pwa.spec.ts",
  "tasks.spec.ts",
  "projects.spec.ts",
  "trash.spec.ts",
  "repeat.spec.ts",
  "quick-add.spec.ts",
];
const loggedIn = { dependencies: ["login"], testIgnore: apart };

export default defineConfig({
  testDir: "./tests/e2e",
  // Creates and migrates a database for this run, and drops it afterwards.
  globalSetup: "./tests/e2e/support/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    // Logs in once. The next two reuse the session.
    { name: "login", testMatch: "login.setup.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "desktop", ...loggedIn, use: { ...devices["Desktop Chrome"], storageState } },
    { name: "phone", ...loggedIn, use: { ...devices["Pixel 7"], storageState } },
    { name: "logged-out", testMatch: "logged-out.spec.ts", use: { ...devices["Desktop Chrome"] } },
    // These empty the task list and change the time zone and language, so each size
    // runs alone when the pages above are done.
    ...(["desktop", "phone"] as const).map((size) => ({
      name: `tasks-${size}`,
      testMatch: [
        "tasks.spec.ts",
        "projects.spec.ts",
        "trash.spec.ts",
        "repeat.spec.ts",
        "quick-add.spec.ts",
      ],
      dependencies: size === "desktop" ? ["desktop", "phone", "logged-out"] : ["tasks-desktop"],
      workers: 1,
      use: { ...devices[size === "desktop" ? "Desktop Chrome" : "Pixel 7"], storageState },
    })),
    // These change the user, end sessions and use up the login limit, so they run
    // alone, one after the other, when the others are done.
    {
      name: "account",
      testMatch: ["account.spec.ts", "language.spec.ts", "pwa.spec.ts"],
      dependencies: ["tasks-phone"],
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    // Starts its own server without a browser, so once is enough.
    { name: "startup", testMatch: "startup.spec.ts" },
  ],
  webServer: {
    // Build first, so the tests never run against a stale build.
    command: "pnpm build && pnpm start",
    // The fixtures are pages with the shared components, for this build only.
    env: { PORT: String(port), DAYMO_E2E_FIXTURES: "1", DATABASE_URL: databaseUrl() },
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

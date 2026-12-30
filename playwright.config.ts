import { defineConfig, devices } from "@playwright/test";

import { parsePort } from "./src/lib/port";

const port = parsePort(process.env.E2E_PORT, 3100);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", testIgnore: "startup.spec.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", testIgnore: "startup.spec.ts", use: { ...devices["Pixel 7"] } },
    // Starts its own server without a browser, so once is enough.
    { name: "startup", testMatch: "startup.spec.ts" },
  ],
  webServer: {
    // Build first, so the tests never run against a stale build.
    command: "pnpm build && pnpm start",
    // The fixtures are pages with the shared components, for this build only.
    env: { PORT: String(port), DAYMO_E2E_FIXTURES: "1" },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

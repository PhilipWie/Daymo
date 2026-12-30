import { defineConfig, devices } from "@playwright/test";

import { parsePort } from "./src/lib/port";

const port = parsePort(process.env.E2E_PORT, 3100);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    // Build first, so the tests never run against a stale build.
    command: "pnpm build && pnpm start",
    env: { PORT: String(port) },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

// The offline page and the service worker. Changes the language of the user and
// puts it back.
import AxeBuilder from "@axe-core/playwright";

import { query } from "./support/database";
import { submitLogin, user } from "./support/login";
import { destinations, paths } from "./support/pages";
import { serverInFront } from "./support/server-in-front";
import { expect, test, type Page } from "./support/test";

// The shared session would skip the login.
test.use({ storageState: { cookies: [], origins: [] } });

let server: Awaited<ReturnType<typeof serverInFront>>;

test.beforeEach(async ({ baseURL }) => {
  await query("update users set locale = 'de'");
  await query("delete from login_failures");
  server = await serverInFront(baseURL!);
});
test.afterEach(async () => {
  await server.stop();
  await query("update users set locale = 'de'");
});

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** Waits until the service worker answers the page visits. */
const controlled = (page: Page) =>
  page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");

/** Every cache of the origin, with what it holds. */
const cachedResponses = (page: Page) =>
  page.evaluate(async () => {
    const found: { name: string; path: string; body: string }[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        const response = await caches.match(request, { cacheName: name });
        found.push({ name, path: new URL(request.url).pathname, body: await response!.text() });
      }
    }
    return found;
  });

async function logInHere(page: Page) {
  await page.goto(`${server.url}/login`);
  await submitLogin(page);
  await expect(page).toHaveURL(`${server.url}/`);
  await controlled(page);
}

test("the caches hold the offline page and nothing about the user", async ({ page }) => {
  await logInHere(page);
  for (const path of paths) {
    await page.goto(`${server.url}${path}`);
    await expect(heading(page)).toBeVisible();
  }
  // Navigation inside the app and a server action.
  await page.goto(`${server.url}/`);
  for (const { name, heading: title = name } of destinations) {
    // A link with a count has it in its name.
    await page.getByRole("link", { name: new RegExp(`^${name}($| |,)`) }).click();
    // The text that is seen: the task pages have a second title for phones.
    await expect(heading(page)).toHaveText(title, { useInnerText: typeof title === "string" });
  }
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  const cached = await cachedResponses(page);
  expect(cached.map(({ path }) => path)).toEqual(["/offline"]);
  expect(cached[0]!.name).toMatch(/^daymo-offline-[\da-f]{16}$/);
  expect(cached[0]!.body).not.toContain(user.username);

  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(`${server.url}/login`);
  expect(await cachedResponses(page)).toEqual(cached);
});

test("the offline page is shown when the server cannot be reached", async ({ page }) => {
  await page.goto(`${server.url}/login`);
  await controlled(page);
  await server.stop();

  await page.goto(`${server.url}/tasks`);

  await expect(heading(page)).toHaveText("Keine Verbindung");
  await expect(page).toHaveTitle("Keine Verbindung · Daymo");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

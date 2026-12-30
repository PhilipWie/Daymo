// Installing the app, the offline page and the service worker. Changes the
// language of the user, so it runs on its own.
import AxeBuilder from "@axe-core/playwright";

import { serviceWorkerScript } from "../../src/server/pwa/service-worker";

import { query } from "./support/database";
import { submitLogin, user } from "./support/login";
import { destinations, paths } from "./support/pages";
import { serverInFront } from "./support/server-in-front";
import {
  chromium,
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "./support/test";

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

async function open(page: Page, path = "/") {
  await page.goto(`${server.url}${path}`);
  await controlled(page);
}

async function logInHere(page: Page) {
  await page.goto(`${server.url}/login`);
  await submitLogin(page);
  await expect(page).toHaveURL(`${server.url}/`);
  await controlled(page);
}

test("everything for installing works without a login", async ({ page, request }) => {
  const files = {
    "/manifest.webmanifest": "application/manifest+json",
    "/sw.js": "text/javascript; charset=utf-8",
    "/offline": "text/html; charset=utf-8",
    "/icons/icon.svg": "image/svg+xml",
    "/icons/icon-192.png": "image/png",
    "/icons/icon-512.png": "image/png",
    "/icons/icon-maskable-512.png": "image/png",
    "/icons/apple-touch-icon.png": "image/png",
  };
  for (const [path, type] of Object.entries(files)) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toContain(type);
  }
  const worker = await request.get("/sw.js");
  expect(worker.headers()["cache-control"]).toBe("no-cache, no-store, must-revalidate");

  await page.goto("/login");
  const attribute = (selector: string, name: string) => page.locator(selector).getAttribute(name);
  expect(await attribute('link[rel="manifest"]', "href")).toBe("/manifest.webmanifest");
  expect(await attribute('link[rel="apple-touch-icon"]', "href")).toBe(
    "/icons/apple-touch-icon.png",
  );
  expect(await attribute('meta[name="mobile-web-app-capable"]', "content")).toBe("yes");
  expect(await attribute('meta[name="apple-mobile-web-app-title"]', "content")).toBe("Daymo");
  expect(await attribute('meta[name="apple-mobile-web-app-status-bar-style"]', "content")).toBe(
    "default",
  );
});

test("Chrome finds nothing that keeps the app from being installed", async ({ watch }) => {
  // The full Chromium in a normal profile: the default headless shell reports
  // nothing at all, and a private window never offers to install.
  const context = await chromium.launchPersistentContext("", { channel: "chromium" });
  watch(context);
  try {
    const page = await context.newPage();
    await open(page, "/login");
    const cdp = await context.newCDPSession(page);
    const problems = async () =>
      (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors.map(
        ({ errorId }) => errorId,
      );

    const { errors, url } = await cdp.send("Page.getAppManifest");
    expect(url).toBe(`${server.url}/manifest.webmanifest`);
    expect(errors).toEqual([]);
    expect(await problems()).toEqual([]);

    // The control: Chrome does report a manifest without icons.
    server.answers.set("/manifest.webmanifest", {
      status: 200,
      type: "application/manifest+json",
      body: JSON.stringify({ name: "Daymo", start_url: "/", display: "standalone" }),
    });
    await page.reload();
    await expect.poll(problems).toContain("manifest-missing-suitable-icon");
  } finally {
    await context.close();
  }
});

test("the caches hold the offline page and nothing about the user", async ({ page }) => {
  await logInHere(page);
  for (const path of paths) {
    await page.goto(`${server.url}${path}`);
    await expect(heading(page)).toBeVisible();
  }
  // Navigation inside the app and a server action.
  await page.goto(`${server.url}/`);
  for (const { name } of destinations) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(heading(page)).toHaveText(name);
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

test("the policy also holds in the worker, and the check sees it", async ({
  page,
  context,
  violations,
}) => {
  await open(page, "/login");
  const [worker] = context.serviceWorkers();

  await worker!.evaluate(() => fetch("http://other.invalid/").catch(() => {}));

  await expect.poll(() => violations.join()).toContain("connect-src");
  violations.length = 0;
});

test("login, redirects and server actions work with the worker", async ({ page, context }) => {
  await open(page, "/login");
  await submitLogin(page);
  await expect(page).toHaveURL(`${server.url}/`);

  await context.clearCookies();
  await page.goto(`${server.url}/settings`);
  await expect(page).toHaveURL(`${server.url}/login?next=%2Fsettings`);
  await submitLogin(page);
  await expect(page).toHaveURL(`${server.url}/settings`);
  await controlled(page);
  await page.getByRole("button", { name: "Abmelden", exact: true }).click();
  await expect(page).toHaveURL(`${server.url}/login`);
});

const texts = {
  de: { title: "Keine Verbindung", retry: "Erneut versuchen" },
  en: { title: "No connection", retry: "Try again" },
};

for (const locale of ["de", "en"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`the offline page in ${locale}, ${theme}`, async ({ page, context }) => {
      await context.addCookies([
        { name: "daymo-locale", value: locale, url: server.url },
        { name: "daymo-theme", value: theme, url: server.url },
      ]);
      // The other scheme, so that only the choice can give the right colours.
      await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
      await open(page, "/login");
      await server.stop();

      await page.goto(`${server.url}/tasks`);

      await expect(heading(page)).toHaveText(texts[locale].title);
      await expect(page).toHaveTitle(`${texts[locale].title} · Daymo`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("body")).toHaveCSS(
        "background-color",
        theme === "light" ? "rgb(250, 249, 247)" : "rgb(23, 22, 20)",
      );
      for (const meta of await page.locator('meta[name="theme-color"]').all()) {
        await expect(meta).toHaveAttribute("content", theme === "light" ? "#faf9f7" : "#171614");
      }
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 640 });
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations).toEqual([]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        ).toBe(0);
      }
      const retry = page.getByRole("button", { name: texts[locale].retry });
      expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);

      // Retry with the keyboard, once the server is back: the page that was asked for.
      await server.start();
      await page.keyboard.press("Tab");
      await expect(retry).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`${server.url}/login?next=%2Ftasks`);
      await expect(page.getByLabel(locale === "de" ? "Passwort" : "Password")).toBeVisible();
    });
  }
}

test("the offline page follows a language change without a reload", async ({ page }) => {
  await logInHere(page);
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await server.stop();

  // A link inside the app: Next.js falls back to a page visit.
  await page.getByRole("link", { name: "Tasks" }).click();

  await expect(heading(page)).toHaveText(texts.en.title);
});

test("a language chosen on another device reaches the offline page", async ({ page }) => {
  await logInHere(page);
  await query("update users set locale = 'en'");
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.cookie)).toContain("daymo-locale=en");
  await server.stop();

  await page.reload();

  await expect(heading(page)).toHaveText(texts.en.title);
});

test("the page loads again when the connection is back", async ({ page, context }) => {
  await open(page, "/login");
  await server.stop();
  await page.reload();
  await expect(heading(page)).toHaveText(texts.de.title);

  await context.setOffline(true);
  await server.start();
  await context.setOffline(false);

  await expect(heading(page)).toHaveText("Anmelden");
});

/** Long enough for a local page, and short enough for a test. */
const shortLimit = 2000;
const slow = { status: 200, type: "text/html", body: "<h1>Slow page</h1>" };

/** Installs a worker that gives up on a page after `shortLimit`. */
async function openImpatient(page: Page, request: APIRequestContext) {
  const offline = await (await request.get("/offline")).text();
  server.answers.set("/sw.js", {
    status: 200,
    type: "text/javascript",
    body: serviceWorkerScript(offline, shortLimit),
  });
  await open(page, "/login");
}

test("a server that never answers leads to the offline page", async ({ page, request }) => {
  await openImpatient(page, request);
  server.answers.set("*", "hang");
  const before = Date.now();

  await page.goto(`${server.url}/login`);

  await expect(heading(page)).toHaveText(texts.de.title);
  expect(Date.now() - before).toBeGreaterThanOrEqual(shortLimit);
});

for (const [name, timing] of [
  ["that starts within the limit", { delay: shortLimit / 2 }],
  ["whose body comes after the limit", { bodyDelay: shortLimit * 1.5 }],
] as const) {
  test(`a slow page ${name} is shown`, async ({ page, request }) => {
    await openImpatient(page, request);
    server.answers.set("*", { ...slow, ...timing });

    const response = await page.goto(`${server.url}/login`);

    expect(response!.fromServiceWorker()).toBe(true);
    await expect(heading(page)).toHaveText("Slow page");
  });
}

test("without a cached offline page, the worker keeps waiting", async ({ page, request }) => {
  await openImpatient(page, request);
  await page.evaluate(async () => {
    for (const name of await caches.keys()) await caches.delete(name);
  });
  server.answers.set("*", { ...slow, delay: shortLimit * 1.5 });

  await page.goto(`${server.url}/login`);

  await expect(heading(page)).toHaveText("Slow page");
});

for (const [name, answer] of [
  ["answers 503", { status: 503, type: "text/html", body: "unavailable" }],
  ["redirects", { status: 302, type: "text/html", body: "", location: "/moved" }],
] as const) {
  test(`the old worker stays while the offline page ${name}`, async ({ page, request }) => {
    await open(page, "/login");
    const before = await cachedResponses(page);
    const changed = (await (await request.get("/offline")).text()).replaceAll(
      texts.de.title,
      "Neue Version",
    );
    // Where the redirect leads: a fine page, but not from the address of the offline page.
    server.answers.set("/moved", { status: 200, type: "text/html", body: changed });
    server.answers.set("/offline", answer);
    server.answers.set("/sw.js", {
      status: 200,
      type: "text/javascript",
      body: serviceWorkerScript(changed),
    });

    // How the installation of the new worker ends.
    const state = await page.evaluate(async () => {
      const registration = (await navigator.serviceWorker.getRegistration())!;
      const ended = new Promise<string>((resolve) => {
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing!;
          worker.addEventListener("statechange", () => {
            if (["redundant", "activated"].includes(worker.state)) resolve(worker.state);
          });
        });
      });
      await registration.update();
      return ended;
    });

    expect(state).toBe("redundant");
    expect(await cachedResponses(page)).toEqual(before);
    await server.stop();
    await page.reload();
    await expect(heading(page)).toHaveText(texts.de.title);
  });
}

test("without cookies, the offline page follows a dark system", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "/login");
  await context.clearCookies();
  await server.stop();

  await page.reload();

  await expect(heading(page)).toHaveText(texts.de.title);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(23, 22, 20)");
  // The one of the two that applies to this system.
  const themeColor = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
      .filter((meta) => matchMedia(meta.media).matches)
      .map((meta) => meta.content),
  );
  expect(themeColor).toEqual(["#171614"]);
});

test("a server error is not shown as offline", async ({ page }) => {
  await open(page, "/login");
  server.answers.set("*", { status: 503, type: "text/plain", body: "Service unavailable" });

  const response = await page.goto(`${server.url}/login`);

  expect(response!.status()).toBe(503);
  expect(response!.fromServiceWorker()).toBe(true);
  await expect(page.locator("body")).toHaveText("Service unavailable");
});

test("a new version replaces the old one after a reload", async ({ page, request }) => {
  await open(page, "/login");
  const [old] = await cachedResponses(page);
  await page.evaluate(async () => (await caches.open("another-app")).put("/x", new Response("x")));

  const changed = (await (await request.get("/offline")).text()).replaceAll(
    texts.de.title,
    "Neue Version",
  );
  server.answers.set("/offline", { status: 200, type: "text/html", body: changed });
  server.answers.set("/sw.js", {
    status: 200,
    type: "text/javascript",
    body: serviceWorkerScript(changed),
  });
  await page.reload();

  await expect
    .poll(async () => (await page.evaluate(() => caches.keys())).filter((n) => n !== old!.name))
    .toHaveLength(2);
  await expect.poll(() => page.evaluate(() => caches.keys())).not.toContain(old!.name);
  expect(await page.evaluate(() => caches.keys())).toContain("another-app");
  await controlled(page);
  await server.stop();
  await page.reload();
  await expect(heading(page)).toHaveText("Neue Version");
});

test("the app works when the worker cannot be registered", async ({ page }) => {
  server.answers.set("/sw.js", { status: 404, type: "text/plain", body: "gone" });
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  const asked = page.context().waitForEvent("console", (message) => /404/.test(message.text()));

  await page.goto(`${server.url}/login`);
  await asked;
  await submitLogin(page);

  await expect(page).toHaveURL(`${server.url}/`);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations())).toHaveLength(0);
});

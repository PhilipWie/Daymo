import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page, type Request } from "@playwright/test";

import { query } from "./support/database";
import { logIn, submitLogin, user } from "./support/login";

const cookieName = "__Host-daymo-session";
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const alert = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });
const count = async (table: string) =>
  Number((await query(`select count(*) from ${table}`))[0].count);

test.beforeEach(async () => {
  await query("delete from login_failures");
});

/** A second browser, logged in on its own. */
async function otherDevice(browser: Browser, password = user.password) {
  const page = await (await browser.newContext()).newPage();
  await logIn(page, password);
  return page;
}

async function sessionCookie(page: Page) {
  return (await page.context().cookies()).find(({ name }) => name === cookieName);
}

test("logging in leads back to the requested page", async ({ page }) => {
  await page.goto("/tasks");
  await submitLogin(page);

  await expect(page).toHaveURL("/tasks");
  await expect(heading(page)).toHaveText("Aufgaben");
  expect(await sessionCookie(page)).toMatchObject({
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  });

  // Already logged in: no form.
  await page.goto("/login?next=/focus");
  await expect(page).toHaveURL("/focus");
});

for (const next of ["//example.com", "https://example.com", "/%5Cexample.com", "/.//example.com"]) {
  test(`logging in never leaves the site for ${next}`, async ({ page }) => {
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await submitLogin(page);

    await expect(page).toHaveURL("/");
  });
}

test("a wrong username and a wrong password look the same", async ({ page }) => {
  await page.goto("/login");
  const results = [];
  for (const [username, password] of [
    ["somebody-else", user.password],
    [user.username, "not-the-password"],
  ] as const) {
    const response = page.waitForResponse((found) => found.request().method() === "POST");
    await submitLogin(page, password, username);
    const status = (await response).status();
    await expect(alert(page)).toHaveText("Benutzername oder Passwort ist falsch.");
    await expect(page.getByLabel("Passwort")).toHaveValue("");
    for (const label of ["Benutzername", "Passwort"]) {
      await expect(page.getByLabel(label)).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByLabel(label)).toHaveAccessibleDescription(
        "Benutzername oder Passwort ist falsch.",
      );
    }
    results.push({ status, form: await page.locator("form").innerText() });
  }

  expect(results[1]).toEqual(results[0]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await sessionCookie(page)).toBeUndefined();
});

test("five failures block further attempts and say for how long", async ({ page }) => {
  await page.goto("/login");
  for (let attempt = 1; attempt <= 5; attempt++) {
    await submitLogin(page, "not-the-password");
    await expect(page.getByLabel("Passwort")).toHaveValue("");
    await expect.poll(() => count("login_failures")).toBe(attempt);
  }

  await submitLogin(page);

  await expect(alert(page)).toHaveText(
    "Zu viele Fehlversuche. Versuch es in 15 Minuten noch einmal.",
  );
  await expect(page).toHaveURL("/login");
  expect(await sessionCookie(page)).toBeUndefined();
});

test("logging out ends the session, also for a copy of the cookie", async ({ page }) => {
  await logIn(page);
  const copy = (await sessionCookie(page))!;
  await page.goto("/settings");
  await button(page, "Abmelden").click();

  await expect(page).toHaveURL("/login");
  await expect.poll(() => sessionCookie(page)).toBeUndefined();

  await page.context().addCookies([copy]);
  await page.goto("/settings");
  await expect(heading(page)).toHaveText("Anmelden");
});

test("a changed cookie is rejected", async ({ page }) => {
  await logIn(page);
  const cookie = (await sessionCookie(page))!;
  const value = (cookie.value.startsWith("A") ? "B" : "A") + cookie.value.slice(1);
  await page.context().addCookies([{ ...cookie, value }]);

  await page.goto("/settings");

  await expect(page).toHaveURL("/login?next=%2Fsettings");
});

test("an expired session is rejected on navigation inside the app", async ({ page }) => {
  await logIn(page);
  await query("update sessions set expires_at = now() - interval '1 second'");

  // Without a full load, so the layout does not run again.
  await page.getByRole("link", { name: "Aufgaben" }).click();

  await expect(heading(page)).toHaveText("Anmelden");
});

test("other devices can be logged out", async ({ page, browser }) => {
  await logIn(page);
  const other = await otherDevice(browser);
  await page.goto("/settings");

  await button(page, "Andere Geräte abmelden").click();

  await expect(
    page.getByRole("status").filter({ hasText: "Alle anderen Geräte wurden abgemeldet." }),
  ).toBeAttached();
  await other.goto("/");
  await expect(heading(other)).toHaveText("Anmelden");
  await page.reload();
  await expect(heading(page)).toHaveText("Einstellungen");
});

/** The request that the browser sends for a server action. */
async function capture(page: Page, name: string): Promise<Request> {
  const sent = page.waitForRequest((request) => !!request.headers()["next-action"]);
  await button(page, name).click();
  const request = await sent;
  await (await request.response())!.finished();
  return request;
}

test("server actions check the session and the origin themselves", async ({
  page,
  playwright,
  baseURL,
}) => {
  await logIn(page);
  await page.goto("/settings");
  // A change that is visible in the database.
  const toEnglish = await capture(page, "English");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await button(page, "Deutsch").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  const cookie = `${cookieName}=${(await sessionCookie(page))!.value}`;
  const locale = async () => (await query("select locale from users"))[0].locale;

  const anonymous = await playwright.request.newContext({ baseURL });
  const headers = await toEnglish.allHeaders();
  delete headers.cookie;
  const post = (path: string, extra: Record<string, string>) =>
    anonymous.post(path, {
      headers: { ...headers, ...extra },
      data: toEnglish.postDataBuffer()!,
      maxRedirects: 0,
    });

  // Without a session, also on the public paths that the proxy lets through.
  for (const path of ["/login", "/settings", "/api/health", "/"]) await post(path, {});
  expect(await locale()).toBe("de");

  // With a session, but from another site.
  const foreign = await post("/settings", { cookie, origin: "https://attacker.example" });
  expect(foreign.status()).toBe(500);
  expect(await locale()).toBe("de");

  // Behind a reverse proxy such as `tailscale serve`, which forwards the public host.
  await post("/settings", {
    cookie,
    origin: "https://daymo.example.test",
    "x-forwarded-host": "daymo.example.test",
  });
  expect(await locale()).toBe("en");

  await query("update users set locale = 'de'");
  await anonymous.dispose();
});

test("another site cannot send the login", async ({ page, playwright, baseURL }) => {
  await page.goto("/login");
  const sent = page.waitForRequest((request) => !!request.headers()["next-action"]);
  await submitLogin(page);
  const request = await sent;
  await expect(page).toHaveURL("/");
  const sessions = await count("sessions");

  const anonymous = await playwright.request.newContext({ baseURL });
  const headers = await request.allHeaders();
  delete headers.cookie;
  const response = await anonymous.post("/login", {
    headers: { ...headers, origin: "https://attacker.example" },
    data: request.postDataBuffer()!,
    maxRedirects: 0,
  });

  expect(response.status()).toBe(500);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(await count("sessions")).toBe(sessions);
  await anonymous.dispose();
});

test("an action after a logout in another tab leads to the login", async ({ page }) => {
  await logIn(page);
  await page.goto("/settings");
  const tab = await page.context().newPage();
  await tab.goto("/settings");
  await button(tab, "Abmelden").click();
  await expect(tab).toHaveURL("/login");

  await button(page, "Andere Geräte abmelden").click();

  await expect(heading(page)).toHaveText("Anmelden");
});

// Changes the password and puts it back.
test("changing the password ends all other sessions", async ({ page, browser }) => {
  const changed = "another-throwaway-password";
  await logIn(page);
  const other = await otherDevice(browser);
  await page.goto("/settings");
  const fields = {
    current: page.getByLabel("Aktuelles Passwort"),
    next: page.getByLabel("Neues Passwort", { exact: true }),
    repeated: page.getByLabel("Neues Passwort wiederholen"),
  };
  await expect(fields.current).toHaveAttribute("autocomplete", "current-password");
  await expect(fields.next).toHaveAttribute("autocomplete", "new-password");
  await expect(fields.repeated).toHaveAttribute("autocomplete", "new-password");

  async function change(current: string, next: string, repeated = next) {
    await fields.current.fill(current);
    await fields.next.fill(next);
    await fields.repeated.fill(repeated);
    await button(page, "Passwort ändern").click();
  }

  await change("not-the-password", changed);
  await expect(fields.current).toHaveAccessibleDescription("Das aktuelle Passwort ist falsch.");
  await change(user.password, "too-short");
  await expect(fields.next).toHaveAccessibleDescription(/Verwende 12 bis 128 Zeichen\./);
  await change(user.password, changed, `${changed}x`);
  await expect(fields.repeated).toHaveAccessibleDescription(
    "Die neuen Passwörter stimmen nicht überein.",
  );

  const before = (await sessionCookie(page))!.value;
  await change(user.password, changed);
  await expect(
    page.getByRole("status").filter({ hasText: "Passwort geändert." }),
  ).toBeAttached();
  expect((await sessionCookie(page))!.value).not.toBe(before);
  await page.reload();
  await expect(heading(page)).toHaveText("Einstellungen");
  await other.goto("/settings");
  await expect(heading(other)).toHaveText("Anmelden");

  await submitLogin(other, user.password);
  await expect(alert(other)).toHaveText("Benutzername oder Passwort ist falsch.");
  await submitLogin(other, changed);
  await expect(other).toHaveURL("/settings");

  await change(changed, user.password);
  await expect.poll(async () => count("sessions")).toBe(1);
});

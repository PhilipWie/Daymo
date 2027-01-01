import { query } from "./support/database";
import { logIn, submitLogin } from "./support/login";
import { expect, test, type Page, type Request } from "./support/test";

// Each test logs in itself, so that the shared session is never ended.
test.use({ storageState: { cookies: [], origins: [] } });

const cookieName = "__Host-daymo-session";
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeEach(async () => {
  await query("delete from login_failures");
});

async function sessionCookie(page: Page) {
  return (await page.context().cookies()).find(({ name }) => name === cookieName);
}

test("logging in leads back to the requested page", async ({ page }) => {
  await page.goto("/tasks");
  await submitLogin(page);

  await expect(page).toHaveURL("/tasks");
  // The text that is seen: the title of phones is there too.
  await expect(heading(page)).toHaveText("Aufgaben", { useInnerText: true });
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

  // An address on another site leads into the app, with a session and after logging in.
  await page.goto("/login?next=https://example.com");
  await expect(page).toHaveURL("/");
  await page.context().clearCookies();
  await page.goto("/login?next=//example.com");
  await submitLogin(page);
  await expect(page).toHaveURL("/");
});

test("logging out ends the session, also for a copy of the cookie", async ({ page }) => {
  await logIn(page);
  const copy = (await sessionCookie(page))!;
  await page.goto("/settings");
  await page.evaluate(() => Object.assign(window, { beforeLogout: true }));
  await button(page, "Abmelden").click();

  await expect(page).toHaveURL("/login");
  await expect.poll(() => sessionCookie(page)).toBeUndefined();
  // A new document: nothing in memory is left.
  expect(await page.evaluate(() => "beforeLogout" in window)).toBe(false);

  await page.goBack();
  await expect(heading(page)).toHaveText("Anmelden");
  await expect(page.getByText("Andere Geräte abmelden")).toHaveCount(0);

  await page.context().addCookies([copy]);
  await page.goto("/settings");
  await expect(heading(page)).toHaveText("Anmelden");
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

import { expect, test, type Page } from "@playwright/test";

const light = "rgb(250, 249, 247)";
const dark = "rgb(23, 22, 20)";

const html = (page: Page) => page.locator("html");
const body = (page: Page) => page.locator("body");
const themeColor = (page: Page) => page.locator('meta[name="theme-color"]');
const choose = (page: Page, name: "Hell" | "Dunkel" | "System") =>
  page.getByRole("group", { name: "Darstellung" }).getByRole("button", { name });

test("the system theme is the default and follows the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");

  await expect(html(page)).toHaveAttribute("data-theme", "system");
  await expect(choose(page, "System")).toHaveAttribute("aria-pressed", "true");
  await expect(body(page)).toHaveCSS("background-color", light);
  await expect(themeColor(page)).toHaveCount(2);

  await page.emulateMedia({ colorScheme: "dark" });

  await expect(body(page)).toHaveCSS("background-color", dark);
});

test("the chosen theme applies at once and stays", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");
  await choose(page, "Dunkel").click();

  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(choose(page, "Dunkel")).toHaveAttribute("aria-pressed", "true");
  await expect(body(page)).toHaveCSS("background-color", dark);
  await expect(themeColor(page)).toHaveAttribute("content", "#171614");

  await page.reload();

  await expect(body(page)).toHaveCSS("background-color", dark);
  const cookie = (await context.cookies()).find(({ name }) => name === "daymo-theme");
  expect(cookie).toMatchObject({ value: "dark", sameSite: "Lax", secure: false });
  expect(Math.round((cookie!.expires - Date.now() / 1000) / 86_400)).toBe(365);

  await choose(page, "Hell").click();
  await page.emulateMedia({ colorScheme: "dark" });

  await expect(body(page)).toHaveCSS("background-color", light);
});

test("the server renders the chosen theme, so nothing flashes", async ({ browser, baseURL }) => {
  // Without JavaScript, only the server can have applied the theme.
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    colorScheme: "light",
  });
  await context.addCookies([{ name: "daymo-theme", value: "dark", url: baseURL }]);
  const page = await context.newPage();

  const response = await page.goto("/");

  expect(await response!.text()).toMatch(/<html[^>]* data-theme="dark"/);
  await expect(body(page)).toHaveCSS("background-color", dark);
  await context.close();
});

test("the theme can be chosen without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/settings");

  await choose(page, "Dunkel").click();

  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await context.close();
});

test("a tampered cookie falls back to the system theme", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "daymo-theme", value: "pink", url: baseURL }]);

  await page.goto("/");

  await expect(html(page)).toHaveAttribute("data-theme", "system");
});

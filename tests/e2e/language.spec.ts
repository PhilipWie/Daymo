import { expect, test, type Page } from "@playwright/test";

import { query } from "./support/database";
import { logIn } from "./support/login";
import { paths } from "./support/pages";

// German has to be the default, whatever the browser asks for.
test.use({ locale: "en-US" });

test.beforeEach(async ({ page }) => {
  await query("update users set locale = 'de'");
  await logIn(page);
});
test.afterAll(async () => {
  await query("update users set locale = 'de'");
});

const html = (page: Page) => page.locator("html");
const button = (page: Page, name: "Deutsch" | "English") => page.getByRole("button", { name });

test("the first visit is German, even with an English browser", async ({ page }) => {
  await page.goto("/settings");

  await expect(html(page)).toHaveAttribute("lang", "de");
  await expect(page.getByRole("group", { name: "Sprache" })).toBeVisible();
  await expect(button(page, "Deutsch")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "English")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "Aufgaben, Kalender und Fokus an einem Ort.",
  );
});

test("the chosen language stays after a reload", async ({ page, context }) => {
  await page.goto("/settings");
  await button(page, "English").click();
  await expect(html(page)).toHaveAttribute("lang", "en");

  await page.reload();

  await expect(html(page)).toHaveAttribute("lang", "en");
  await expect(page.getByRole("group", { name: "Language" })).toBeVisible();
  await expect(button(page, "English")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "Tasks, calendar and focus in one place.",
  );

  const cookie = (await context.cookies()).find(({ name }) => name === "daymo-locale");
  expect(cookie).toMatchObject({
    name: "daymo-locale",
    value: "en",
    sameSite: "Lax",
    secure: false,
  });
  const days = (cookie!.expires - Date.now() / 1000) / 86_400;
  expect(Math.round(days)).toBe(365);
});

test("the chosen language is the user's, on every device", async ({ page, context, browser }) => {
  await page.goto("/settings");
  await button(page, "English").click();
  await expect(html(page)).toHaveAttribute("lang", "en");
  expect((await query("select locale from users"))[0].locale).toBe("en");

  // The cookie does not count while somebody is logged in.
  await context.clearCookies({ name: "daymo-locale" });
  await page.reload();
  await expect(html(page)).toHaveAttribute("lang", "en");

  const other = await (await browser.newContext()).newPage();
  await other.goto("/login");
  await expect(html(other)).toHaveAttribute("lang", "de");
  await logIn(other);
  await expect(html(other)).toHaveAttribute("lang", "en");

  // After the logout, the cookie serves the login page.
  await other.goto("/settings");
  await other.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Log in");
});

test("nothing scrolls sideways in English", async ({ page }) => {
  await query("update users set locale = 'en'");

  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 640 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        const cramped = [...document.querySelectorAll("nav a, button")].filter(
          (element) => element.scrollWidth > element.clientWidth,
        );
        return { page: root.scrollWidth - root.clientWidth, cramped: cramped.length };
      });
      expect(overflow, path).toEqual({ page: 0, cramped: 0 });
    }
  }
});

test("the language can be switched with the keyboard", async ({ page }) => {
  await page.goto("/settings");

  await button(page, "Deutsch").focus();
  await page.keyboard.press("Tab");
  await expect(button(page, "English")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(html(page)).toHaveAttribute("lang", "en");
  await expect(button(page, "English")).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");

  await expect(html(page)).toHaveAttribute("lang", "de");
});

test("an unknown address shows a translated page", async ({ page }) => {
  const response = await page.goto("/does-not-exist");

  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle("Seite nicht gefunden · Daymo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Seite nicht gefunden");

  await page.getByRole("link", { name: "Zur Startseite" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await button(page, "English").click();
  await expect(html(page)).toHaveAttribute("lang", "en");
  await page.goto("/does-not-exist");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
});

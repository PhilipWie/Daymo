import { expect, test, type Page } from "@playwright/test";

// German has to be the default, whatever the browser asks for.
test.use({ locale: "en-US" });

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

test("a tampered cookie falls back to German", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "daymo-locale", value: "fr", url: baseURL }]);

  await page.goto("/settings");

  await expect(html(page)).toHaveAttribute("lang", "de");
  await expect(button(page, "Deutsch")).toHaveAttribute("aria-pressed", "true");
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

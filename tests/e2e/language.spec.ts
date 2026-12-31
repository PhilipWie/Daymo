import { query } from "./support/database";
import { logIn } from "./support/login";
import { expect, test, type Page } from "./support/test";

// German has to be the default, whatever the browser asks for.
// Its own session, not the shared one.
test.use({ locale: "en-US", storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await query("update users set locale = 'de'");
  await logIn(page);
});
test.afterAll(async () => {
  await query("update users set locale = 'de'");
});

const html = (page: Page) => page.locator("html");
const button = (page: Page, name: "Deutsch" | "English") => page.getByRole("button", { name });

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

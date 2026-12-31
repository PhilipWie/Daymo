import { destinations } from "./support/pages";
import { expect, test, type Page } from "./support/test";

const nav = (page: Page) => page.getByRole("navigation", { name: "Hauptmenü" });

const title = "every destination can be reached and is marked as current";
test(title, { tag: "@phone" }, async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Heute · Daymo");

  for (const { path, name } of [...destinations].reverse()) {
    await nav(page).getByRole("link", { name }).click();

    await expect(page).toHaveURL(path);
    await expect(page).toHaveTitle(`${name} · Daymo`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText(name);
  }
});

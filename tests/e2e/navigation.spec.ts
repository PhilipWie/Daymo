import { destinations } from "./support/pages";
import { expect, test, type Page } from "./support/test";

const nav = (page: Page) => page.getByRole("navigation", { name: "Hauptmenü" });

/** The navigation with this link: on phones, some are only in the menu. */
async function navWith(page: Page, name: string) {
  const link = nav(page).getByRole("link", { name });
  const menuButton = page.getByRole("button", { name: "Menü" });
  if ((await link.isVisible()) || !(await menuButton.isVisible())) return nav(page);
  await menuButton.click();
  return page.getByRole("navigation", { name: "Menü", exact: true });
}

const title = "every destination can be reached and is marked as current";
test(title, { tag: "@phone" }, async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Heute · Daymo");

  for (const { path, name, heading = name } of [...destinations].reverse()) {
    await (await navWith(page, name)).getByRole("link", { name }).click();

    await expect(page).toHaveURL(path);
    await expect(page).toHaveTitle(`${name} · Daymo`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    // The count of open tasks may follow the name.
    const current = (await navWith(page, name)).locator('[aria-current="page"]');
    await expect(current).toHaveText(new RegExp(`^${name}`));
    // Closes the menu, if it was opened.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
});

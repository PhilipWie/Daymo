import AxeBuilder from "@axe-core/playwright";

import { clearData, dataPaths, longTitle, openWithData, seedData } from "./support/demo-data";
import { expect, test } from "./support/test";

test.beforeEach(({ page, baseURL }) => seedData(page, baseURL!));
test.afterAll(clearData);

for (const theme of ["light", "dark"]) {
  test(`no page has WCAG violations in the ${theme} theme`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);

    for (const path of dataPaths) {
      await openWithData(page, path);
      if (path === "/tasks") {
        // With a task in the panel beside the list. Without hydration a click does nothing.
        await page.waitForLoadState("networkidle");
        await page.getByRole("button", { name: longTitle }).click();
        await expect(page.getByRole("region", { name: longTitle })).toBeVisible();
      }

      // The calendar opens at the present time, so an entry can be half under the
      // heading, where the check takes its box for too small. From 8:00, all show.
      const grid = page.locator("[data-scrolls]").filter({ visible: true });
      if (await grid.count()) {
        await page.waitForLoadState("networkidle");
        await grid.first().evaluate((element) => {
          element.scrollTop = 8 * element.querySelector<HTMLElement>("[data-hour]")!.offsetHeight;
        });
      }

      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      expect(violations, path).toEqual([]);
    }
  });
}

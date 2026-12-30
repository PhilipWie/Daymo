import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { paths } from "./support/pages";

// The `desktop` and `phone` projects run this on both sizes.
for (const theme of ["light", "dark"]) {
  for (const path of paths) {
    test(`${path} has no WCAG violations in the ${theme} theme`, async ({
      page,
      context,
      baseURL,
    }) => {
      await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      expect(violations).toEqual([]);
    });
  }
}

import AxeBuilder from "@axe-core/playwright";

import { clearData, dataPaths, openWithData, seedData } from "./support/demo-data";
import { expect, test } from "./support/test";

test.beforeEach(({ page, baseURL }) => seedData(page, baseURL!));
test.afterAll(clearData);

for (const theme of ["light", "dark"]) {
  test(`no page has WCAG violations in the ${theme} theme`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);

    for (const path of [...dataPaths, "/login"]) {
      // With a session, the login leads into the app. It comes last.
      if (path === "/login") await context.clearCookies({ name: "__Host-daymo-session" });
      await openWithData(page, path);

      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      expect(violations, path).toEqual([]);
    }
  });
}

import { test as setup } from "@playwright/test";

import { logIn, storageState } from "./support/login";

setup("log in once for the other tests", async ({ page }) => {
  await logIn(page);
  await page.context().storageState({ path: storageState });
});

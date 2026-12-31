import { logIn, storageState } from "./support/login";
import { test as setup } from "./support/test";

setup("log in once for the other tests", async ({ page }) => {
  await logIn(page);
  await page.context().storageState({ path: storageState });
});

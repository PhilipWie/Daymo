// What the tests of the task views share.
import { type Locator, type Page } from "./test";

export async function open(page: Page, path = "/tasks/inbox") {
  await page.goto(path);
  // Without hydration the buttons do nothing yet.
  await page.waitForLoadState("networkidle");
}

export const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });

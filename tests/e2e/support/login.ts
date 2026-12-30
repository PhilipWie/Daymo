import { expect, type Page } from "@playwright/test";

/** Invented credentials for the temporary database. */
export const user = { username: "e2e-user", password: "e2e-throwaway-password" };

export const storageState = "test-results/.auth/session.json";

/** Fills in and submits the login form that is on the page. */
export async function submitLogin(page: Page, password = user.password, username = user.username) {
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
}

export async function logIn(page: Page, password = user.password) {
  await page.goto("/login");
  await submitLogin(page, password);
  await expect(page).toHaveURL("/");
}

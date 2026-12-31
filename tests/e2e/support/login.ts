import { expect, type Page } from "@playwright/test";

/** Invented credentials for the temporary database. */
export const user = { username: "e2e-user", password: "e2e-throwaway-password" };

/** A cookie of the right shape that names no session, so that it gets past the proxy. */
export const madeUpSession = `__Host-daymo-session=${"A".repeat(43)}`;

export const storageState = "test-results/.auth/session.json";

/** Fills in and submits the login form that is on the page. */
export async function submitLogin(page: Page) {
  await page.locator('input[name="username"]').fill(user.username);
  await page.locator('input[name="password"]').fill(user.password);
  await page.locator('form button[type="submit"]').click();
}

export async function logIn(page: Page) {
  await page.goto("/login");
  await submitLogin(page);
  await expect(page).toHaveURL("/");
}

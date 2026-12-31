// What the tests of the task views share.
import AxeBuilder from "@axe-core/playwright";

import { expect, type Locator, type Page, type Route } from "./test";

export async function open(page: Page, path = "/tasks") {
  await page.goto(path);
  // Without hydration the buttons do nothing yet.
  await page.waitForLoadState("networkidle");
}

export const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
export const changes = "**/api/tasks";
const isChange = (route: Route) => route.request().method() === "POST";

/**
 * Holds back the changes that the page sends, until the test lets them go.
 * Reading the list again is not held back.
 */
export async function holdChanges(page: Page) {
  const held: Route[] = [];
  let holding = true;
  let count = 0;
  await page.route(changes, async (route) => {
    if (!isChange(route)) return route.fallback();
    count++;
    if (!holding) return route.fallback();
    held.push(route);
  });
  const next = async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
  return {
    /** How many changes the page has sent. */
    sent: () => count,
    /** The next request, to answer later. */
    next,
    /** The next request fails as without a network. */
    fail: async () => (await next()).abort("internetdisconnected"),
    pass: async () => (await next()).continue(),
    /** Lets everything through from now on. */
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
    },
  };
}

/** The next change arrives at the server, but its answer gets lost. */
export async function loseAnswer(page: Page) {
  let lost = false;
  await page.route(changes, async (route) => {
    if (lost || !isChange(route)) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

/** Whether the browser would ask before closing the tab. */
export const warnsOnClose = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));

export async function violations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return result.violations;
}

/** What sticks out sideways, and what is too small to touch. */
export function measure(page: Page) {
  return page.evaluate(() => {
    const scope = document.querySelector("dialog[open]") ?? document.querySelector("main")!;
    const small = [
      ...scope.querySelectorAll<HTMLElement>("button, input, select, textarea, summary"),
    ]
      .filter((element) => element.checkVisibility() && element.getAttribute("type") !== "hidden")
      // Hidden inputs behind a label that is the target.
      .filter((element) => !element.matches("input.sr-only"))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width < 44 || box.height < 44;
      })
      .map((element) => element.outerHTML);
    const root = document.documentElement;
    const inside = scope.scrollWidth - scope.clientWidth;
    return { overflow: root.scrollWidth - root.clientWidth, inside, small };
  });
}
export const fits = { overflow: 0, inside: 0, small: [] };

/** To another list, the tags or the trash. Narrow screens have them behind a button. */
export async function toList(page: Page, name: string) {
  const lists = page.getByRole("navigation", { name: "Listen" });
  const toggle = page.getByRole("button", { name: /^Listen:/ });
  // Not before one of the two is there, after a navigation.
  await expect(lists.or(toggle).first()).toBeVisible();
  if ((await toggle.isVisible()) && !(await lists.isVisible())) await toggle.click();
  await lists.getByRole("link", { name: new RegExp(`^${name}( ,|$)`) }).click();
}

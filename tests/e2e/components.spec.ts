// The shared components in a real browser, on a page that only the test build has.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const path = "/fixtures/components";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "A dialog" });
const dismiss = (page: Page) => button(page, "Hinweis schließen");
const announced = (page: Page) => page.getByRole("status").filter({ hasText: "Saved" });

async function open(page: Page) {
  await page.goto(path);
  // Without hydration the buttons do nothing yet.
  await page.waitForLoadState("networkidle");
}

async function violations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return result.violations;
}

/** What sticks out of the page or the dialog, and what is too small to touch. */
function measure(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const scope = document.querySelector("dialog[open]") ?? document.body;
    const small = [...scope.querySelectorAll<HTMLElement>("a, button, input")]
      .filter((element) => !element.matches('[href="#content"]') && element.checkVisibility())
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width < 44 || box.height < 44;
      })
      .map((element) => element.outerHTML);
    return { overflow: root.scrollWidth - root.clientWidth, small };
  });
}

for (const theme of ["light", "dark"]) {
  test(`the components are accessible in the ${theme} theme`, async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
    await open(page);
    await button(page, "Load").click();
    await button(page, "Notify").click();
    await expect(announced(page)).toBeAttached();
    expect(await violations(page)).toEqual([]);

    await button(page, "Open dialog").click();
    await expect(dialog(page)).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}

test("the components fit narrow screens and have large targets", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await button(page, "Load").click();
  await button(page, "Notify").click();
  expect(await measure(page)).toEqual({ overflow: 0, small: [] });

  await button(page, "Open dialog").click();
  await expect(dialog(page)).toBeVisible();
  expect(await measure(page)).toEqual({ overflow: 0, small: [] });
});

test("the dialog is centred and inside the screen", async ({ page }) => {
  await open(page);
  await button(page, "Open dialog").click();

  const box = (await dialog(page).boundingBox())!;
  const { width, height } = page.viewportSize()!;

  expect(Math.abs(box.x - (width - box.x - box.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y - (height - box.y - box.height))).toBeLessThanOrEqual(1);
  expect(box.x).toBeGreaterThanOrEqual(16);
});

test("the keyboard stays in the dialog, and Escape returns the focus", async ({ page }) => {
  await open(page);
  await button(page, "Open dialog").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Schließen")).toBeFocused();

  for (const key of ["Tab", "Shift+Tab"]) {
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press(key);
      // The browser's own controls are reachable, the page behind the dialog is not.
      const outside = await page.evaluate(
        () =>
          document.activeElement !== document.body && !document.activeElement!.closest("dialog"),
      );
      expect(outside, `${key} ${step}`).toBe(false);
    }
  }
  await page.keyboard.press("Escape");

  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Open dialog")).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
});

test("the dialog can start on a field and copes with a removed opener", async ({ page }) => {
  await open(page);
  await button(page, "Open on the field").click();
  await expect(dialog(page).getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");

  await button(page, "Open and remove the button").click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("main")).toBeFocused();
});

test("a notification can be used and is announced again", async ({ page }) => {
  await open(page);
  await button(page, "Notify").click();
  await expect(announced(page)).toBeAttached();
  await expect(button(page, "Notify")).toBeFocused();

  // The same text once more: the region is emptied and filled again.
  await page.evaluate(() => {
    const region = [...document.querySelectorAll('[role="status"]')].find(
      (element) => element.textContent === "Saved",
    )!;
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => seen.push(region.textContent!)).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await button(page, "Notify").click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
    .toEqual(["", "Saved"]);

  await dismiss(page).click();
  await expect(dismiss(page)).toBeHidden();
});

test("a notification stays usable while a dialog is open", async ({ page }) => {
  await open(page);
  await button(page, "Open dialog").click();
  await dialog(page).getByRole("button", { name: "Notify" }).click();

  // Inside the dialog, it is neither inert nor behind the backdrop.
  await expect(dialog(page).getByRole("status").filter({ hasText: "Saved" })).toBeAttached();
  await dismiss(page).click({ trial: true });
  await dismiss(page).click();

  await expect(dismiss(page)).toBeHidden();
  await expect(dialog(page)).toBeVisible();
});

test("a notification survives opening and closing a dialog", async ({ page }) => {
  await open(page);
  await button(page, "Notify").click();
  await button(page, "Open dialog").click();
  await expect(dialog(page).getByRole("button", { name: "Hinweis schließen" })).toBeVisible();

  await page.keyboard.press("Escape");

  await expect(dialog(page)).toBeHidden();
  await dismiss(page).click();
  await expect(dismiss(page)).toBeHidden();
});

test("disabled and pending buttons ignore clicks and keys", async ({ page }) => {
  await open(page);
  await button(page, "Disabled").click({ force: true });
  await page.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(page.getByText("Submitted 0")).toBeVisible();

  await button(page, "Start").click();

  await expect(button(page, "Start")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Start")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Wird ausgeführt" })).toBeAttached();
});

test("the loading state is announced", async ({ page }) => {
  await open(page);
  await button(page, "Load").click();

  await expect(page.getByRole("status").filter({ hasText: "Wird geladen" })).toBeAttached();
});

test("a failing page shows the error state inside the app and focuses it", async ({ page }) => {
  await open(page);
  await button(page, "Break the page").click();

  const heading = page.getByRole("heading", { level: 1, name: "Etwas ist schiefgelaufen" });
  await expect(heading).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Hauptmenü" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await measure(page)).toEqual({ overflow: 0, small: [] });
});

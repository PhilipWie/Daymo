// Narrow screens. Runs in the `phone` project only, see `playwright.config.ts`.
import { paths } from "./support/pages";
import { expect, test } from "./support/test";

// 320 px is what WCAG 1.4.10 asks for.
test("nothing scrolls sideways at 320 px", { tag: "@phone" }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });

  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      // Also catches labels that are cut off or run into each other.
      const cramped = [...document.querySelectorAll("nav a, button")].filter(
        (element) => element.scrollWidth > element.clientWidth,
      );
      return { page: root.scrollWidth - root.clientWidth, cramped: cramped.length };
    });
    expect(overflow, path).toEqual({ page: 0, cramped: 0 });
  }
});

test("touch targets are at least 44 px on phones", { tag: "@phone" }, async ({ page }) => {
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary")]
        // The skip link only appears with the focus.
        .filter((element) => !element.matches('[href="#content"]') && element.checkVisibility())
        // A radio button or checkbox is touched at its label.
        .map((element) => {
          const label = element.matches("[type=radio], [type=checkbox]") && element.closest("label");
          return { element, box: (label || element).getBoundingClientRect() };
        })
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ element }) => element.outerHTML),
    );
    expect(small, path).toEqual([]);
  }
});

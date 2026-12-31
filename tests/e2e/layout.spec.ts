// Narrow screens. Runs in the `phone` project only, see `playwright.config.ts`.
import {
  clearData,
  dataPaths,
  longTitle,
  openWithData,
  seedData,
} from "./support/demo-data";
import { expect, test } from "./support/test";

test.beforeEach(({ page, baseURL }) => seedData(page, baseURL!));
test.afterAll(clearData);

// The pieces on the time axis are as large as their length and as narrow as
// their neighbours make them. So only their height is checked, for a short one.

// 320 px is what WCAG 1.4.10 asks for.
test(
  "nothing scrolls sideways at 320 px",
  { tag: "@phone" },
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });

    for (const path of dataPaths) {
      await openWithData(page, path);

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        // Also catches labels that are cut off or run into each other.
        const cramped = [...document.querySelectorAll("nav a, button")].filter(
          (element) =>
            !element.closest("[data-axis]") &&
            element.scrollWidth > element.clientWidth,
        );
        return {
          page: root.scrollWidth - root.clientWidth,
          cramped: cramped.length,
        };
      });
      expect(overflow, path).toEqual({ page: 0, cramped: 0 });
    }

    // A list opens over the dialog, inside the window, and Escape closes only it.
    await openWithData(page, "/tasks/inbox");
    await page
      .getByRole("button", { name: longTitle, exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    for (const [name, option] of [
      ["Projekt", "Haushalt"],
      ["Priorität", "Hoch"],
    ]) {
      const field = dialog.getByRole("combobox", { name });
      const list = dialog.getByRole("listbox", { name });
      await field.click();
      await expect(list.getByRole("option", { name: option })).toBeInViewport({
        ratio: 1,
      });
      const box = (await list.boundingBox())!;
      expect(
        Math.min(
          box.x,
          box.y,
          320 - box.x - box.width,
          640 - box.y - box.height,
        ),
      ).toBeGreaterThanOrEqual(0);

      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect(field).toBeVisible();

      await field.click();
      await list.getByRole("option", { name: option }).click();
      await expect(field).toContainText(option!);
    }
  },
);

test(
  "touch targets are at least 44 px on phones",
  { tag: "@phone" },
  async ({ page }) => {
    for (const path of dataPaths) {
      await openWithData(page, path);

      const small = await page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            "a, button, input, select, textarea, summary",
          ),
        ]
          // The skip link only appears with the focus.
          .filter(
            (element) =>
              !element.matches('[href="#content"]') &&
              element.checkVisibility(),
          )
          .filter((element) => !element.closest("[data-axis]"))
          // A radio button or checkbox is touched at its label.
          .map((element) => {
            const label =
              element.matches("[type=radio], [type=checkbox]") &&
              element.closest("label");
            return { element, box: (label || element).getBoundingClientRect() };
          })
          .filter(({ box }) => box.width < 44 || box.height < 44)
          .map(({ element }) => element.outerHTML),
      );
      expect(small, path).toEqual([]);

      if (path === "/calendar?view=day") {
        const short = await page
          .getByRole("button", { name: /Anruf/ })
          .boundingBox();
        expect(short!.height).toBeGreaterThanOrEqual(44);
      }
    }
  },
);

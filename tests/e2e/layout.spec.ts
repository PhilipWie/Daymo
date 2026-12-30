import { expect, test } from "@playwright/test";

import { paths } from "./support/pages";

// 360 px is the narrowest phone. 640 × 360 is a 1280 × 720 window zoomed to 200 %.
for (const viewport of [
  { width: 360, height: 640 },
  { width: 640, height: 360 },
  { width: 768, height: 600 },
  { width: 2560, height: 1440 },
]) {
  test(`nothing scrolls sideways at ${viewport.width} px`, async ({ page, context, baseURL }) => {
    await page.setViewportSize(viewport);

    for (const locale of ["de", "en"]) {
      await context.addCookies([{ name: "daymo-locale", value: locale, url: baseURL }]);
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
        expect(overflow, `${locale} ${path}`).toEqual({ page: 0, cramped: 0 });
      }
    }
  });
}

test("touch targets are at least 44 px on phones", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Only needed for touch screens.");

  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary")]
        // The skip link only appears with the focus and is checked in `navigation.spec.ts`.
        .filter((element) => !element.matches('[href="#content"]') && element.checkVisibility())
        .map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ element }) => element.outerHTML),
    );
    expect(small, path).toEqual([]);
  }
});

test("reduced motion stops animations and transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const styles = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.cssText = "animation: probe 1s infinite; transition: opacity 1s";
    const style = getComputedStyle(probe);
    return [style.animationName, style.transitionDuration];
  });

  expect(styles).toEqual(["none", "0s"]);
});

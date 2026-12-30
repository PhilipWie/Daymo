import { expect, test } from "@playwright/test";

import { paths } from "./support/pages";

// 320 px is what WCAG 1.4.10 asks for, 360 px a narrow phone. 640 × 360 is a 1280 × 720 window zoomed to 200 %.
for (const viewport of [
  { width: 320, height: 640 },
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

test("the content stays clear of the safe areas", async ({ page, context, isMobile }) => {
  // A notched phone held sideways, or upright for the `phone` project.
  await page.setViewportSize(
    isMobile ? { width: 390, height: 844 } : { width: 844, height: 390 },
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { left: 47, right: 47, bottom: 21 },
  });

  for (const path of paths) {
    await page.goto(path);
    const { width } = page.viewportSize()!;
    const heading = page.getByRole("heading", { level: 1 });
    const box = (await heading.boundingBox())!;
    expect(box.x, path).toBeGreaterThanOrEqual(47);
    expect(box.x + box.width, path).toBeLessThanOrEqual(width - 47);

    for (const element of await page.locator("nav a, main button, main a").all()) {
      const target = (await element.boundingBox())!;
      expect(target.x, path).toBeGreaterThanOrEqual(47);
      expect(target.x + target.width, path).toBeLessThanOrEqual(width - 47);
    }
  }
});

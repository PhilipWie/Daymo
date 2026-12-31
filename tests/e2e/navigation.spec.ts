import { destinations } from "./support/pages";
import { expect, test, type Page } from "./support/test";

const nav = (page: Page) => page.getByRole("navigation", { name: "Hauptmenü" });

test("every destination can be reached and is marked as current", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Heute · Daymo");

  for (const { path, name } of [...destinations].reverse()) {
    await nav(page).getByRole("link", { name }).click();

    await expect(page).toHaveURL(path);
    await expect(page).toHaveTitle(`${name} · Daymo`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText(name);
  }
});

test("the navigation is a bottom bar on phones and a sidebar on desktop", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const viewport = page.viewportSize()!;
  const links = await nav(page).getByRole("link").all();
  const boxes = await Promise.all(links.map(async (link) => (await link.boundingBox())!));

  expect(boxes).toHaveLength(5);
  if (isMobile) {
    for (const box of boxes) expect(box.y + box.height).toBeGreaterThan(viewport.height - 2);
  } else {
    expect(new Set(boxes.map((box) => box.x)).size).toBe(1);
    expect(boxes[0]!.x).toBeLessThan(50);
    const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(title.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
  }
});

test("the skip link is the first stop and leads to the content", async ({ page }) => {
  await page.goto("/");
  const skip = page.getByRole("link", { name: "Zum Inhalt springen" });

  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  const box = (await skip.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");

  await expect(page.getByRole("main")).toBeFocused();
});

test("the navigation works with the keyboard and shows the focus", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  // Quick add comes first, as in the sidebar.
  await page.keyboard.press("Tab");
  const quickAdd = page.getByRole("button", { name: "Schnell erfassen" });
  await expect(quickAdd).toBeFocused();
  await expect(quickAdd).toHaveCSS("outline-style", "solid");

  for (const { name } of destinations) {
    await page.keyboard.press("Tab");
    const link = nav(page).getByRole("link", { name });
    await expect(link).toBeFocused();
    await expect(link).toHaveCSS("outline-style", "solid");
    await expect(link).toHaveCSS("outline-width", "2px");
  }
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL("/settings");
});

test("the bottom bar never hides the focused element", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Only phones have a bottom bar.");
  // Low enough that the settings have to scroll.
  await page.setViewportSize({ width: 390, height: 300 });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const bar = (await nav(page).boundingBox())!;

  const controls = await page.getByRole("main").locator("button, input:visible, select").all();
  await controls[0]!.focus();
  for (const control of controls) {
    await expect(control).toBeFocused();
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    await page.keyboard.press("Tab");
  }
});

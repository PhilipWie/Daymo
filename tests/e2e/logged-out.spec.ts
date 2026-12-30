// Without a session. Nothing here may log in or fail to, because that would
// change what the other tests see.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { paths } from "./support/pages";

// German has to be the default, whatever the browser asks for.
test.use({ locale: "en-US" });

for (const path of [...paths, "/fixtures/components"]) {
  test(`${path} leads to the login without showing anything`, async ({ page, request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(303);
    expect(await response.text()).not.toContain("<h1");

    await page.goto(path);

    await expect(page).toHaveURL(
      path === "/" ? "/login" : `/login?next=${encodeURIComponent(path)}`,
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Anmelden");
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });
}

test("a made-up cookie gets no page either", async ({ page, context }) => {
  await context.addCookies([
    {
      name: "__Host-daymo-session",
      value: "A".repeat(43),
      domain: "127.0.0.1",
      path: "/",
      secure: true,
    },
  ]);

  for (const path of ["/", "/settings"]) {
    // The first gate lets it through, the check against the database does not.
    const response = await page.request.get(path, {
      maxRedirects: 0,
      headers: { cookie: `__Host-daymo-session=${"A".repeat(43)}` },
    });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toMatch(/^\/login/);

    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Anmelden");
  }
});

test("the API answers 401, and health stays public", async ({ request }) => {
  const api = await request.get("/api/tasks");
  expect(api.status()).toBe(401);
  expect(await api.json()).toEqual({ error: "unauthorized" });

  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
});

test("the login form is ready for password managers", async ({ page }) => {
  await page.goto("/login");

  await expect(page).toHaveTitle("Anmelden · Daymo");
  const username = page.getByLabel("Benutzername");
  await expect(username).toHaveAttribute("autocomplete", "username");
  await expect(username).toHaveAttribute("name", "username");
  const password = page.getByLabel("Passwort");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(password).toHaveAttribute("type", "password");
});

test("the login page takes the language from the cookie", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "daymo-locale", value: "en", url: baseURL }]);
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Log in");

  await context.addCookies([{ name: "daymo-locale", value: "fr", url: baseURL }]);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Anmelden");
});

for (const theme of ["light", "dark"]) {
  test(`the login page is accessible and fits phones in the ${theme} theme`, async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 640 });
      await page.goto("/login");

      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(violations).toEqual([]);
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll<HTMLElement>("input, button")]
          .filter((element) => element.checkVisibility())
          .filter((element) => element.getBoundingClientRect().height < 44).length,
      }));
      expect(layout).toEqual({ overflow: 0, small: 0 });
    }
  });
}

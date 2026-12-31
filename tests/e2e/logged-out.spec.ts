// Without a session. Nothing here may log in or fail to, because that would
// change what the other tests see.
import { madeUpSession } from "./support/login";
import { paths } from "./support/pages";
import { expect, test } from "./support/test";

// German has to be the default, whatever the browser asks for.
test.use({ locale: "en-US", storageState: { cookies: [], origins: [] } });

test("every page leads to the login without showing anything", async ({ page, request }) => {
  for (const path of paths) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(303);
    expect(await response.text(), path).not.toContain("<h1");

    await page.goto(path);

    await expect(page).toHaveURL(path === "/" ? "/login" : `/login?next=${encodeURIComponent(path)}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Anmelden");
    await expect(page.getByRole("navigation")).toHaveCount(0);
  }
});

test("the API answers 401, and health stays public", async ({ request }) => {
  const api = await request.get("/api/tasks");
  expect(api.status()).toBe(401);
  expect(await api.json()).toEqual({ error: "unauthorized" });
  // Past the proxy, the route checks the session itself.
  const madeUp = await request.get("/api/tasks", { headers: { Cookie: madeUpSession } });
  expect(madeUp.status()).toBe(401);

  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
});

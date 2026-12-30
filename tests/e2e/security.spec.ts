// The security headers and what the content security policy blocks. Without a session.
import { paths } from "./support/pages";
import { expect, test } from "./support/test";

// The worker would answer the page visits instead of `page.route`.
test.use({ serviceWorkers: "block" });

const nonceOf = (policy: string) => /'nonce-([\w+/=]+)'/.exec(policy)?.[1];

test("every kind of response has the security headers", async ({ page, request }) => {
  await page.goto("/login");
  const buildFile = await page.locator('script[src^="/_next/static/"]').first().getAttribute("src");

  const responses = {
    "a page": "/login",
    "a redirect": "/tasks",
    "a 401": "/api/tasks",
    "the health check": "/api/health",
    "a file of the build": buildFile!,
    "a missing file of the build": "/_next/static/missing.js",
    "an icon": "/icons/icon.svg",
    "the manifest": "/manifest.webmanifest",
    "the service worker": "/sw.js",
    "the offline page": "/offline",
  };
  for (const [name, path] of Object.entries(responses)) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers, name).toMatchObject({
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "same-origin",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": expect.stringContaining("camera=(), "),
    });
    expect(headers["content-security-policy"], name).toContain("frame-ancestors 'none'");
    expect(headers, name).not.toHaveProperty("x-powered-by");
    expect(headers, name).not.toHaveProperty("strict-transport-security");
  }
});

test("the policy of a page is strict and has a new nonce each time", async ({ request }) => {
  const policies = [];
  for (let index = 0; index < 2; index++) {
    const response = await request.get("/login", {
      // Replaced by the proxy, so a client cannot choose the nonce.
      headers: { "content-security-policy": "script-src 'nonce-chosenbytheclient'" },
    });
    const policy = response.headers()["content-security-policy"]!;
    const nonce = nonceOf(policy);
    expect(nonce).toHaveLength(24);
    // Next.js puts the same nonce on its scripts.
    const html = await response.text();
    const scripts = html.match(/<script\b[^>]*>/g)!;
    expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`))).toEqual([]);
    policies.push(policy);
  }

  expect(nonceOf(policies[0]!)).not.toBe(nonceOf(policies[1]!));
  expect(policies[0]!.replace(/'nonce-[^']+'/, "'nonce-…'")).toBe(
    "default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self'; " +
      "connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; " +
      "form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
});

test("unknown addresses and the offline page work within their policies", async ({ page }) => {
  for (const path of [...paths, "/offline"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});

for (const path of ["/login", "/offline"]) {
  test(`injected scripts do not run on ${path}`, async ({ page, violations }) => {
    // As if the server had put user input into the page without escaping it.
    await page.route(`**${path}`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        "</body>",
        `<script>window.injectedScript = true</script>
         <img src="/missing.png" onerror="window.injectedHandler = true"></body>`,
      );
      await route.fulfill({ response, body });
    });

    await page.goto(path);
    await page.waitForLoadState("networkidle");

    expect(await page.evaluate(() => Object.keys(window).filter((k) => k.startsWith("injected"))))
      .toEqual([]);
    // Also shows that the shared check notices violations.
    const blocked = violations.splice(0).join("\n");
    expect(blocked).toContain("script-src");
  });
}

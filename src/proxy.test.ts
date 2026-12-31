import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "./proxy";
import { sessionCookieName } from "./server/auth/cookie";

const origin = "http://daymo.invalid";

function call(path: string, headers: Record<string, string> = {}, method = "GET") {
  return proxy(new NextRequest(`${origin}${path}`, { headers, method }));
}

const passes = (response: Response) => response.headers.get("x-middleware-next") === "1";

describe("proxy", () => {
  it.each([
    "/login",
    "/login?next=/tasks",
    "/api/health",
    "/manifest.webmanifest",
    "/sw.js",
    "/offline",
    "/icons/icon-192.png",
  ])("lets everybody reach %s", (path) => {
    expect(passes(call(path))).toBe(true);
  });

  it.each([
    "/",
    "/tasks",
    "/settings",
    "/does-not-exist",
    "/login/x",
    "/loginx",
    "/favicon.ico",
    "/offline/x",
    "/sw.js.map",
    "/icons",
    "/icons/other.png",
  ])(
    "redirects %s to the login",
    (path) => {
      const response = call(path);

      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location")!);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("next")).toBe(path === "/" ? null : path);
    },
  );

  it.each(["/api", "/api/tasks", "/api/health/x", "/api/healthz"])("answers %s with 401", (path) => {
    const response = call(path);

    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
  });

  it("leaves a server action request of a page to the action", () => {
    const action = { "next-action": "0123" };

    expect(passes(call("/settings", action, "POST"))).toBe(true);
    // Only that: not a visit with the header, and not the API.
    expect(call("/settings", action).status).toBe(303);
    expect(call("/settings", {}, "POST").status).toBe(303);
    expect(call("/api/tasks", action, "POST").status).toBe(401);
  });

  it("lets a request with a session cookie through and names the page itself", () => {
    const response = call("/tasks?a=1", {
      cookie: `${sessionCookieName}=anything`,
      "x-daymo-path": "//evil.example",
    });

    expect(passes(response)).toBe(true);
    expect(response.headers.get("x-middleware-request-x-daymo-path")).toBe("/tasks?a=1");
  });

  it("sets a policy with a new nonce on every answer, and hands it to Next.js", () => {
    const cookie = { cookie: `${sessionCookieName}=anything` };
    const [page, redirect, api] = [call("/", cookie), call("/"), call("/api/tasks")];
    const policy = (response: Response) => response.headers.get("content-security-policy");

    for (const response of [page, redirect, api]) {
      expect(policy(response)).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
    }
    expect(page.headers.get("x-middleware-request-content-security-policy")).toBe(policy(page));
    expect(policy(call("/", cookie))).not.toBe(policy(page));
  });

  it("ignores an empty session cookie", () => {
    expect(call("/tasks", { cookie: `${sessionCookieName}=` }).status).toBe(303);
  });
});

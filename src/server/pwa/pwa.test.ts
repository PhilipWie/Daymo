import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, offlineContentSecurityPolicy } from "../security-headers";

import { offlinePage } from "./offline-page";
import { serviceWorkerScript } from "./service-worker";

const version = (script: string) => /^const version = "([\da-f]{16})";/.exec(script)?.[1];

describe("service worker version", () => {
  it("stays the same for the same offline page", () => {
    expect(version(serviceWorkerScript("a"))).toBeDefined();
    expect(serviceWorkerScript("a")).toBe(serviceWorkerScript("a"));
  });

  it("changes with the offline page and the time limit", () => {
    expect(version(serviceWorkerScript("b"))).not.toBe(version(serviceWorkerScript("a")));
    expect(version(serviceWorkerScript("a", 1))).not.toBe(version(serviceWorkerScript("a")));
  });

  it("waits 10 seconds for a page", () => {
    expect(serviceWorkerScript("a")).toContain("const navigationTimeout = 10000;");
  });
});

describe("offline page", () => {
  it("contains both languages", () => {
    expect(offlinePage).toContain("<h1>Keine Verbindung</h1>");
    expect(offlinePage).toContain("<h1>No connection</h1>");
  });

  it("loads nothing else", () => {
    expect(offlinePage).not.toMatch(/\s(src|href)=|url\(|@import/);
  });

  it("allows its own script and style by their hashes", () => {
    const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

    expect(offlineContentSecurityPolicy("<style>a{}</style><script>b()</script>")).toBe(
      `default-src 'none'; script-src ${hash("b()")}; style-src ${hash("a{}")}; ` +
        "form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
  });
});

describe("policy of the app", () => {
  it("allows eval and inline styles only in development", () => {
    expect(contentSecurityPolicy("n", false)).not.toContain("unsafe");
    expect(contentSecurityPolicy("n", true)).toContain("'strict-dynamic' 'unsafe-eval';");
    expect(contentSecurityPolicy("n", true)).toContain("style-src 'self' 'unsafe-inline';");
  });
});

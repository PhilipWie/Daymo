import { describe, expect, it } from "vitest";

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
});

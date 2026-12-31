import { describe, expect, it } from "vitest";

import { activeEntry, activeTab, currentOf } from "./active";

const entries = [
  "/",
  "/tasks",
  "/tasks/inbox",
  "/tasks/projects/a",
  "/tasks/projects/b",
  "/calendar",
  "/focus",
  "/settings",
];

describe("the active entry", () => {
  it.each([
    ["/", "/"],
    ["/tasks", "/tasks"],
    ["/tasks/inbox", "/tasks/inbox"],
    ["/tasks/projects/a", "/tasks/projects/a"],
    ["/tasks/search", "/tasks"],
    ["/tasks/tags", "/tasks"],
    ["/calendar", "/calendar"],
    ["/focus", "/focus"],
    ["/trash", "/settings"],
    ["/history", "/settings"],
    ["/settings", "/settings"],
  ])("of %s is %s, and no other", (pathname, entry) => {
    expect(entries.filter((href) => currentOf(href, pathname))).toEqual([entry]);
  });

  it("marks no entry for an unknown address", () => {
    expect(entries).not.toContain(activeEntry("/tasks-archive"));
  });

  it("tells the page itself from the section around it", () => {
    expect(currentOf("/tasks", "/tasks")).toBe("page");
    expect(currentOf("/tasks", "/tasks/search")).toBe("true");
  });

  it.each(["/trash", "/history"])("marks the settings as the area of %s", (pathname) => {
    expect(currentOf("/settings", pathname)).toBe("true");
    expect(currentOf("/settings", pathname, activeTab)).toBe("true");
  });

  it.each(["/tasks", "/tasks/inbox", "/tasks/projects/a", "/tasks/search", "/tasks/tags"])(
    "marks the tasks in the tab bar on %s",
    (pathname) => {
      expect(activeTab(pathname)).toBe("/tasks");
    },
  );

  it("marks no tab for what is in the menu", () => {
    for (const pathname of ["/trash", "/history", "/settings"]) {
      expect(["/", "/tasks", "/calendar", "/focus"]).not.toContain(activeTab(pathname));
    }
  });
});

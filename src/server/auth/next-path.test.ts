import { describe, expect, it } from "vitest";

import { loginPath, safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it.each(["/", "/tasks", "/settings?tab=a#b", "/tasks?q=a%2F%2Fb", "/a%20b", "/does-not-exist"])(
    "keeps the local path %s",
    (path) => expect(safeNextPath(path)).toBe(path),
  );

  it.each([
    "//evil.example",
    "///evil.example",
    "https://evil.example",
    "http://evil.example/tasks",
    "javascript:alert(1)",
    "evil.example",
    "tasks",
    "",
    "\\\\evil.example",
    "/\\evil.example",
    "\\/evil.example",
    "/tasks\\..\\x",
    "/%2F%2Fevil.example",
    "/%2fevil.example",
    "/%5Cevil.example",
    "/%255Cevil.example",
    "/%252F%252Fevil.example",
    "%2F%2Fevil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/%09/evil.example",
    "/%0d%0aSet-Cookie:x",
    "/.//evil.example",
    "/tasks/..//evil.example",
    "/%2e%2e//evil.example",
    " //evil.example",
    "/%",
    "/login",
    "/login?next=/tasks",
    "/logout",
    "/logout?next=/tasks",
    "/tasks/../logout",
    `/${"a".repeat(2001)}`,
    null,
    undefined,
    ["/tasks", "//evil.example"],
  ])("rejects %j", (value) => expect(safeNextPath(value)).toBe("/"));

  it("encodes the path into the login address", () => {
    expect(loginPath("/tasks?q=1&a=2")).toBe("/login?next=%2Ftasks%3Fq%3D1%26a%3D2");
    expect(loginPath("/")).toBe("/login");
    expect(loginPath("//evil.example")).toBe("/login");
    expect(loginPath(null)).toBe("/login");
  });
});

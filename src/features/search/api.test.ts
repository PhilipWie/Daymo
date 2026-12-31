import { afterEach, describe, expect, it, vi } from "vitest";

import { ask } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a request of the search view", () => {
  it("has what is searched for in its body only, never in its address", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    await ask({ type: "search", query: "q=secret", shown: [] });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/tasks/search");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject({ query: "q=secret" });
  });
});

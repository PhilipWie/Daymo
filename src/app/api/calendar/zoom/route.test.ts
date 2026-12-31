import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const set = vi.hoisted(() => vi.fn());
vi.mock("@/server/preference-cookie", () => ({ setPreferenceCookie: set }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => ({}),
  requireSession: async () => ({}),
}));

const post = (body: unknown, origin = "http://daymo.test") =>
  POST(
    new Request("http://daymo.test/api/calendar/zoom", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, Host: "daymo.test" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => set.mockClear());

describe("the size of the calendar", () => {
  it("is kept in a cookie", async () => {
    expect((await post({ zoom: -2 })).status).toBe(200);
    expect(set).toHaveBeenCalledWith("daymo-calendar-zoom", "-2");
  });

  it.each([{ zoom: 4 }, { zoom: "1" }, { zoom: 1, more: true }, {}])("refuses %o", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(set).not.toHaveBeenCalled();
  });

  it("is not set from another origin", async () => {
    expect((await post({ zoom: 1 }, "http://other.test")).status).toBe(403);
    expect(set).not.toHaveBeenCalled();
  });
});

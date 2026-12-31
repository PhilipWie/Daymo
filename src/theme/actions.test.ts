import { describe, expect, it, vi } from "vitest";

import { setPreferenceCookie } from "@/server/preference-cookie";

import { setColorSet } from "./actions";

// The protection of actions has tests of its own.
vi.mock("@/server/auth/protected", () => ({
  protectedAction:
    (handler: (session: unknown, data: FormData) => Promise<void>) => (data: FormData) =>
      handler({}, data),
}));
vi.mock("@/server/preference-cookie", () => ({ setPreferenceCookie: vi.fn() }));

function choice(color?: string) {
  const data = new FormData();
  if (color !== undefined) data.set("color", color);
  return data;
}

describe("setColorSet", () => {
  it("stores a known colour set", async () => {
    await setColorSet(choice("orange"));

    expect(setPreferenceCookie).toHaveBeenCalledExactlyOnceWith("daymo-color", "orange");
  });

  it.each(["pink", "", undefined])("stores nothing for %s", async (color) => {
    vi.mocked(setPreferenceCookie).mockClear();

    await setColorSet(choice(color));

    expect(setPreferenceCookie).not.toHaveBeenCalled();
  });
});

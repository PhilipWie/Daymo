// The root layout puts the choices of the device on the page.
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { colorCookieName, themeColors, themeCookieName } from "@/lib/theme";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "de", getTranslations: vi.fn() }));
vi.mock("./fonts", () => ({ fontClassName: "fonts" }));
vi.mock("./globals.css", () => ({}));

const { default: RootLayout, generateViewport } = await import("./layout");

const html = async () =>
  ((await RootLayout({ children: null, params: Promise.resolve({}) })) as ReactElement<Record<string, unknown>>).props;

beforeEach(() => jar.clear());

describe("the root layout", () => {
  it("is green until a colour is chosen", async () => {
    expect(await html()).toMatchObject({ "data-color": "green", "data-theme": "system" });
  });

  it("has the chosen colour and theme, also for the browser's own bar", async () => {
    jar.set(colorCookieName, "blue").set(themeCookieName, "dark");
    expect(await html()).toMatchObject({ "data-color": "blue", "data-theme": "dark" });
    expect((await generateViewport()).themeColor).toBe(themeColors.blue.dark);
  });

  it("is green for a colour that it does not know", async () => {
    jar.set(colorCookieName, "pink\" onload=");
    expect(await html()).toMatchObject({ "data-color": "green" });
  });
});

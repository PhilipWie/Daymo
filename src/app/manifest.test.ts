import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { themeColors } from "@/lib/theme";
import { publicPaths } from "@/server/auth/public-paths";

import manifest from "./manifest";

/** Width and height from the header of a PNG file. */
function pngSize(path: string): string {
  const file = readFileSync(`public${path}`);
  expect(file.subarray(1, 4).toString()).toBe("PNG");
  return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
}

describe("manifest", () => {
  const { icons = [], ...app } = manifest();

  it("describes an installable app in the colours of the tokens", () => {
    // `theme.test.ts` compares these with `globals.css`.
    expect(app).toEqual({
      id: "/",
      name: "Daymo",
      short_name: "Daymo",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: themeColors.green.light,
      theme_color: themeColors.green.light,
    });
  });

  it("has icons of 192 and 512 px and a maskable one", () => {
    expect(icons.map(({ sizes, purpose }) => `${sizes} ${purpose ?? "any"}`)).toEqual([
      "192x192 any",
      "512x512 any",
      "512x512 maskable",
    ]);
  });

  it.each(icons)("has $src in the declared size, without a login", ({ src, sizes }) => {
    expect(pngSize(src)).toBe(sizes);
    expect(publicPaths).toContain(src);
  });

  it("has an Apple touch icon of 180 px", () => {
    expect(pngSize("/icons/apple-touch-icon.png")).toBe("180x180");
  });
});

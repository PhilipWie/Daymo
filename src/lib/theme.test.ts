import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { offlineColors } from "@/server/pwa/offline-page";

import { projectColors } from "./project-colors";
import { parseTheme, themeColors, parseThemeCookie } from "./theme";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

const tokens = new Map(
  [...css.matchAll(/--([\w-]+): light-dark\((#[\da-f]{6}), (#[\da-f]{6})\);/g)].map(
    ([, name, light, dark]) => [name!, { light: light!, dark: dark! }],
  ),
);

/** Relative luminance as defined by WCAG 2.2. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(first: string, second: string): number {
  const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high! + 0.05) / (low! + 0.05);
}

describe("theme", () => {
  it.each([
    ["light", "light"],
    ["dark", "dark"],
    ["system", "system"],
    ["blue", "system"],
    [undefined, "system"],
  ])("parses %s as %s", (value, expected) => {
    expect(parseTheme(value)).toBe(expected);
  });

  it("reads the theme from the cookies", () => {
    expect(parseThemeCookie("daymo-locale=en; daymo-theme=dark")).toBe("dark");
    expect(parseThemeCookie("old-daymo-theme=dark")).toBe("system");
    expect(parseThemeCookie("")).toBe("system");
  });

  it("gives the browser the background colour of the page", () => {
    expect(tokens.get("background")).toEqual(themeColors);
  });

  it("gives the offline page the same colours", () => {
    for (const [name, colors] of Object.entries(offlineColors)) {
      expect(tokens.get(name), name).toEqual(colors);
    }
  });
});

const backgrounds = ["background", "surface", "accent-soft"];

// Text needs 4.5:1, the focus ring and the borders of controls need 3:1 (WCAG 2.2 AA).
const pairs: [foreground: string, background: string, minimum: number][] = [
  ...backgrounds.flatMap((background): [string, string, number][] => [
    ["text", background, 4.5],
    ["text-muted", background, 4.5],
    ["accent", background, 4.5],
    ["focus-ring", background, 3],
    ["border-control", background, 3],
  ]),
  ["danger", "background", 4.5],
  ["danger", "surface", 4.5],
  ["accent-text", "accent", 4.5],
  ["danger-text", "danger", 4.5],
  // The dots of the projects, as graphics.
  ...projectColors.flatMap(({ name }) =>
    backgrounds.map((background): [string, string, number] => [`project-${name}`, background, 3]),
  ),
];

describe.each(["light", "dark"] as const)("contrast in the %s theme", (theme) => {
  it.each(pairs)("%s on %s reaches %s:1", (foreground, background, minimum) => {
    const ratio = contrast(tokens.get(foreground)![theme], tokens.get(background)![theme]);

    expect(ratio).toBeGreaterThanOrEqual(minimum);
  });
});

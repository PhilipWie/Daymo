import { globSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { offlineColors } from "@/server/pwa/offline-page";

import { projectColors } from "./project-colors";
import {
  colorSets,
  navColors,
  parseColorCookie,
  parseColorSet,
  parseTheme,
  parseThemeCookie,
  themeColorEntries,
  themeColors,
  type ColorSet,
} from "./theme";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

type Tokens = Map<string, { light: string; dark: string }>;

const parse = (block: string): Tokens =>
  new Map(
    [...block.matchAll(/--([\w-]+): light-dark\((#[\da-f]{6}), (#[\da-f]{6})\);/g)].map(
      ([, name, light, dark]) => [name!, { light: light!, dark: dark! }],
    ),
  );

/** The blocks of `globals.css` that start with exactly this selector. */
const blocks = (selector: string) =>
  [...css.matchAll(/^([^\s@/}][^{}]*?) \{\n([^{}]*)\}/gm)]
    .filter(([, found]) => found === selector)
    .map(([, , body]) => body!)
    .join("\n");

/** What green sets and every other set overrides. */
const hues = parse(blocks(':root,\n[data-color="green"]'));
/** The tokens of the default, green. */
const tokens: Tokens = new Map([...parse(blocks(":root")), ...hues]);

const otherSets = colorSets.filter((color) => color !== "green");
const overrides = (color: ColorSet) =>
  color === "green" ? hues : parse(blocks(`[data-color="${color}"]`));
const tokensOf = (color: ColorSet): Tokens => new Map([...tokens, ...overrides(color)]);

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

  it.each([
    ["grey", "grey"],
    ["green", "green"],
    ["pink", "green"],
    ["", "green"],
    [undefined, "green"],
  ])("parses %s as the colour set %s", (value, expected) => {
    expect(parseColorSet(value)).toBe(expected);
  });

  it("reads the colour set from the cookies", () => {
    expect(parseColorCookie("daymo-theme=dark; daymo-color=blue")).toBe("blue");
    expect(parseColorCookie("old-daymo-color=blue")).toBe("green");
    expect(parseColorCookie("")).toBe("green");
  });

  it.each(colorSets)("gives the browser the background colour of the page in %s", (color) => {
    expect(tokensOf(color).get("background")).toEqual(themeColors[color]);
  });

  it.each(colorSets)("gives phones the colour of the page header in %s", (color) => {
    expect(tokensOf(color).get("nav")).toEqual(navColors[color]);
    expect(themeColorEntries("dark", color)).toEqual([
      { media: "(max-width: 47.99rem)", color: navColors[color].dark },
      { media: "all", color: themeColors[color].dark },
    ]);
  });

  it("gives phones the background of a page with a plain header", () => {
    const phone = "(max-width: 47.99rem)";
    expect(themeColorEntries("light", "green", { plain: true })).toEqual([
      { media: phone, color: "#ffffff" },
      { media: "all", color: themeColors.green.light },
    ]);
    expect(themeColorEntries("dark", "green", { plain: true })[0]).toEqual({
      media: phone,
      color: themeColors.green.dark,
    });
  });

  it("follows the theme of the system", () => {
    expect(themeColorEntries("system", "green").map(({ media }) => media)).toEqual([
      "(max-width: 47.99rem) and (prefers-color-scheme: light)",
      "(max-width: 47.99rem) and (prefers-color-scheme: dark)",
      "(prefers-color-scheme: light)",
      "(prefers-color-scheme: dark)",
    ]);
  });

  it("gives the offline page the same colours", () => {
    for (const [name, colors] of Object.entries(offlineColors)) {
      expect(tokens.get(name), name).toEqual(colors);
    }
  });
});

type Pair = [foreground: string, background: string, minimum: number];

/** Every combination of the two lists. */
const on = (foregrounds: string[], backgrounds: string[], minimum: number): Pair[] =>
  foregrounds.flatMap((foreground) =>
    backgrounds.map((background): Pair => [foreground, background, minimum]),
  );

const surfaces = ["background", "surface", "surface-hover", "surface-active"];
const fills = ["control", "control-soft", "accent-soft"];
const dark = ["nav", "nav-hover", "accent", "accent-deep"];

// Text needs 4.5:1. The focus ring, the borders of fields and graphics that carry
// meaning need 3:1 (WCAG 2.2 AA).
const pairs: Pair[] = [
  ...on(["text", "text-strong", "text-muted", "accent-ink"], [...surfaces, ...fills], 4.5),
  ...on(["danger-ink"], [...surfaces, "control", "control-soft", "danger-soft"], 4.5),
  ...on(["text"], ["danger-soft"], 4.5),
  ...on(["focus-ring"], [...surfaces, ...fills], 3),
  ...on(["accent-ring"], dark, 3),
  ...on(["input"], surfaces, 3),
  // The fill of checkboxes and of the progress of the focus timer.
  ...on(["accent"], ["background", "surface"], 3),
  ...on(["on-accent"], ["accent", "accent-deep", "nav", "nav-hover"], 4.5),
  ...on(["on-accent-muted"], ["accent", "accent-deep"], 4.5),
  ...on(["nav-text"], ["nav", "nav-hover"], 4.5),
  ...on(["nav-muted"], ["nav", "nav-hover"], 4.5),
  ...on(["nav-active-text"], ["nav-active"], 4.5),
  ...on(["accent-soft-ink"], ["accent-soft", ...surfaces], 4.5),
  ...on(["on-selected"], ["selected"], 4.5),
  // The colours of projects. Their names are also the stored choice in the app.
  ...projectColors.flatMap(({ name }) => {
    const solid = `project-${name}`;
    return [
      // Also in the chosen entry of a list or form.
      ...on([solid], [...surfaces, "accent-soft"], 3),
      ...on(["on-solid"], [solid], 3),
      // Dots in the navigation and in the header of phones.
      ...on([`${solid}-on-nav`], ["nav", "nav-hover"], 3),
      ...on([`${solid}-ink`], [...surfaces, `${solid}-soft`], 4.5),
      ...on(["text"], [`${solid}-soft`], 4.5),
      // A completed time block.
      ...on(["text-muted"], [`${solid}-soft`], 4.5),
    ];
  }),
];

// Tailwind says nothing about a class or variable that does not exist: the
// element only loses its colour.
describe("names", () => {
  it("lead to variables that exist", () => {
    const mapped = [...css.matchAll(/--(?:color|shadow)-[\w-]+: var\(--([\w-]+)\)/g)];
    const missing = mapped.map(([, name]) => name).filter((name) => !css.includes(`  --${name}:`));

    expect(mapped.length).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });

  it("are not the ones from before the new design", () => {
    const old =
      /(?<![\w-])(?:(?:bg|text|border|outline|fill|stroke|decoration)-(?:danger|danger-text|accent-text)|border-control|rounded-md)(?![\w-])/;
    const root = new URL("../", import.meta.url).pathname;
    const files = globSync("**/*.{ts,tsx}", { cwd: root }).filter((f) => !f.includes(".test."));

    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => old.test(readFileSync(root + file, "utf8")))).toEqual([]);
  });
});

describe("contrast pairs", () => {
  it("cover every colour of the theme", () => {
    const used = new Set(pairs.flatMap(([foreground, background]) => [foreground, background]));
    // A divider between areas, which needs no contrast.
    used.add("border");

    expect([...tokens.keys()].filter((name) => !used.has(name))).toEqual([]);
  });
});

describe("colour sets", () => {
  const isGrey = (hex: string) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5);

  it("move every tinted colour with the set", () => {
    // Danger and the colours of projects mean the same in every set.
    const tinted = [...tokens]
      .filter(([name]) => !/^(danger|project)-/.test(name))
      .filter(([, { light, dark }]) => !isGrey(light) || !isGrey(dark))
      .map(([name]) => name);

    expect(tinted.filter((name) => !hues.has(name))).toEqual([]);
  });

  it.each(otherSets)("%s overrides what green sets, and keeps none of its hue", (color) => {
    const set = overrides(color);

    expect([...set.keys()]).toEqual([...hues.keys()]);
    for (const [name, green] of hues) {
      for (const theme of ["light", "dark"] as const) {
        if (!isGrey(green[theme])) expect(set.get(name)![theme], name).not.toBe(green[theme]);
      }
    }
  });
});

describe.each(colorSets)("contrast in the %s set", (color) => {
  const set = tokensOf(color);

  describe.each(["light", "dark"] as const)("in the %s theme", (theme) => {
    it.each(pairs)("%s on %s reaches %s:1", (foreground, background, minimum) => {
      const ratio = contrast(set.get(foreground)![theme], set.get(background)![theme]);

      expect(ratio).toBeGreaterThanOrEqual(minimum);
    });
  });
});

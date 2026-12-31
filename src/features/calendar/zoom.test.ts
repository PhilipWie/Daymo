import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { layoutDay } from "./layout";
import { timed } from "./test-events";
import { hourHeight, hourLabelEvery, maxZoom, minPieceMinutes, minZoom, nearestZoom, parseZoom } from "./zoom";

const steps = Array.from({ length: maxZoom - minZoom + 1 }, (_, index) => minZoom + index);
const css = readFileSync("src/app/globals.css", "utf8");
const inCss = (zoom: number) =>
  [...css.matchAll(new RegExp(`\\[data-zoom="${zoom}"\\] \\{\\s*--hour: (\\d+)px`, "g"))].map(
    (match) => Number(match[1]),
  );

describe("the steps", () => {
  it("are eight, from the whole day to large hours", () => {
    expect(steps.map((zoom) => hourHeight(zoom))).toEqual([16, 24, 32, 40, 52, 76, 112, 160]);
  });

  it("have these heights in the styles, never less on a phone", () => {
    // The default size is that of `--hour` itself.
    const defaults = [...css.matchAll(/:root \{[^}]*?--hour: (\d+)px/g)].map((match) => Number(match[1]));
    for (const zoom of steps) {
      const [phone, desktop] = zoom === 0 ? defaults : inCss(zoom);
      expect(desktop).toBe(hourHeight(zoom));
      expect(phone).toBe(hourHeight(zoom, false));
      expect(phone).toBeGreaterThanOrEqual(desktop!);
    }
  });

  it("are chosen by proportion", () => {
    expect(nearestZoom(1, true)).toBe(minZoom);
    expect(nearestZoom(1000, true)).toBe(maxZoom);
    // Between 52 and 76 the middle in proportion is about 62.9.
    expect(nearestZoom(62, true)).toBe(0);
    expect(nearestZoom(63.5, true)).toBe(1);
    expect(nearestZoom(88, false)).toBe(0);
  });

  it("draw a short piece at least 24 px high", () => {
    for (const zoom of steps) {
      expect((minPieceMinutes(zoom) / 60) * hourHeight(zoom)).toBeGreaterThanOrEqual(24);
    }
    expect(minPieceMinutes(0)).toBe(30);
    expect(minPieceMinutes(minZoom)).toBe(90);
  });

  it("draw the shortest piece of a phone at least 44 px high in the largest step", () => {
    const [phone] = inCss(maxZoom);
    expect((minPieceMinutes(maxZoom) / 60) * phone!).toBeGreaterThanOrEqual(44);
  });

  it("label every second hour only in the smallest one", () => {
    expect(steps.map(hourLabelEvery)).toEqual([2, 1, 1, 1, 1, 1, 1, 1]);
  });

  it.each([
    ["-3", -3],
    ["0", 0],
    ["3", 3],
    [undefined, 0],
    ["", 0],
    ["-4", -4],
    ["4", 0],
    ["-5", 0],
    ["1.5", 0],
    [" 1", 0],
    ["1e0", 0],
    ["large", 0],
  ])("reads the cookie %j as %i", (value, zoom) => {
    expect(parseZoom(value)).toBe(zoom);
  });
});

describe("short entries in a small size", () => {
  const events = [
    timed("Eins", "2026-12-31T09:00", "2026-12-31T09:15"),
    timed("Zwei", "2026-12-31T09:30", "2026-12-31T09:45"),
    timed("Spät", "2026-12-31T23:45", "2027-01-01T00:00"),
  ];
  const boxes = (zoom: number) =>
    layoutDay(events, "2026-12-31", "Europe/Berlin", minPieceMinutes(zoom)).map(
      ({ start, end, column, columns }) => [start, end, column, columns],
    );

  it("share the width once their minimum makes them overlap", () => {
    expect(boxes(-3)).toEqual([
      [540, 605, 0, 2],
      [570, 635, 1, 2],
      [1375, 1440, 0, 1],
    ]);
    expect(boxes(3)).toEqual([
      [540, 557, 0, 1],
      [570, 587, 0, 1],
      [1423, 1440, 0, 1],
    ]);
  });
});

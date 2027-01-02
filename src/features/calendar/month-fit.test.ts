import { describe, expect, it } from "vitest";

import { cellLines, fitLines, linesThatFit, MAX_LINES } from "./month-fit";

describe("fitLines", () => {
  it.each([
    [0, 3, [], 0],
    [1, 2, [2], 0],
    [1, 9, [MAX_LINES], 0],
    [2, 2, [1, 1], 0],
    [2, 5, [3, 2], 0],
    [3, 7, [3, 2, 2], 0],
    [3, 2, [1], 2],
    [9, 4, [1, 1, 1], 6],
    [2, 1, [], 2],
    [2, 0, [], 2],
  ])("shares %i entries over %i lines", (count, lines, shown, more) => {
    expect(fitLines(count, lines)).toEqual({ shown, more });
  });
});

describe("linesThatFit", () => {
  it("never lets the blocks, their gaps and the count go over the height", () => {
    for (let count = 1; count <= 12; count++) {
      for (let height = 1.25; height <= 15; height += 1 / 16) {
        const { shown, more } = fitLines(count, linesThatFit(height, count));
        const blocks = shown.reduce((sum, lines) => sum + lines + 0.25, 0);
        const rows = shown.length + (more ? 1 : 0);
        const used = blocks + (more ? 1 : 0) + Math.max(rows - 1, 0) * 0.125;
        expect(used, `${count} entries in ${height}`).toBeLessThanOrEqual(height + 0.001);
        expect(shown.length + more).toBe(count);
      }
    }
  });

  it("leaves no entry out that has a line of its own", () => {
    expect(linesThatFit(2.625, 2)).toBe(2);
    expect(linesThatFit(2.5, 2)).toBe(1);
    expect(linesThatFit(3, 5)).toBe(2);
  });
});

describe("cellLines", () => {
  it.each([
    [0, 1],
    [1.5, 1],
    [3.1, 1],
    [3.125, 2],
    [4.7, 2],
    [4.75, 3],
    [20, 3],
  ])("fits into %d rem", (height, lines) => {
    expect(cellLines(height)).toBe(lines);
  });
});

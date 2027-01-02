import { describe, expect, it } from "vitest";

import { axisMinute, instantAt, movedStart, plannedStart, shifted, wallOf } from "./drag-math";

const zone = "Europe/Berlin";
const day = 24 * 60;
const iso = (value: Date) => value.toISOString();

describe("the axis", () => {
  it("has a minute for each place, and stays within the day", () => {
    expect(axisMinute(100, 100, 1440)).toBe(0);
    expect(axisMinute(360, 100, 520)).toBe(720);
    expect(axisMinute(0, 100, 1440)).toBe(0);
    expect(axisMinute(9000, 100, 1440)).toBe(day);
    expect(axisMinute(5, 0, 0)).toBe(0);
  });

  it("moves in steps, and not at all for less than half of one", () => {
    expect(shifted(550, 7)).toBe(550);
    expect(shifted(550, 8)).toBe(555);
    expect(shifted(540, 50)).toBe(585);
    expect(shifted(540, -day)).toBe(540 - day);
  });

  it("keeps a moved start within the shown days", () => {
    expect(movedStart(540, -1000, 7)).toBe(0);
    expect(movedStart(540, 99_999, 7)).toBe(7 * day - 15);
    // It began before them.
    expect(movedStart(-60, 30, 7)).toBe(-30);
    expect(movedStart(-60, -600, 7)).toBe(-60);
  });

  it("plans from the step under the pointer, within the day", () => {
    expect(plannedStart(554, 1)).toBe(540);
    expect(plannedStart(day, 1)).toBe(day - 15);
    expect(plannedStart(day + 8, 7)).toBe(day);
  });

  it("counts over midnight", () => {
    const instant = instantAt(day + 30, "2026-12-31", zone);
    expect(iso(instant)).toBe("2026-12-31T23:30:00.000Z");
    expect(wallOf(instant, "2026-12-31", zone)).toBe(day + 30);
  });
});


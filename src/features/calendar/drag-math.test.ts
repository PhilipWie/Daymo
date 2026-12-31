import { describe, expect, it } from "vitest";

import {
  axisMinute,
  instantAt,
  movedStart,
  plannedStart,
  resized,
  shiftDays,
  shifted,
  wallOf,
  withLength,
} from "./drag-math";
import { draftOf } from "./draft";
import { allDay, timed } from "./test-events";

const zone = "Europe/Berlin";
const HOUR = 3_600_000;
const day = 24 * 60;
const iso = (value: Date) => value.toISOString();
const span = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) => [iso(startsAt), iso(endsAt)];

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

describe("lengths and clock changes", () => {
  // Spring forward on 29 March 2026, back on 25 October 2026.
  it("keeps the elapsed time over a skipped hour", () => {
    const start = instantAt(90, "2026-03-29", zone);
    expect(span(withLength(start, 2 * HOUR, zone))).toEqual([
      "2026-03-29T00:30:00.000Z",
      "2026-03-29T02:30:00.000Z",
    ]);
  });

  it("starts after a skipped time", () => {
    expect(iso(instantAt(150, "2026-03-29", zone))).toBe("2026-03-29T01:30:00.000Z");
  });

  it("takes the length on the clock for an end that local time cannot name", () => {
    // 02:00 and one hour is 02:00 again, in its second pass.
    const start = instantAt(120, "2026-10-25", zone);
    expect(span(withLength(start, HOUR, zone))).toEqual([
      "2026-10-25T00:00:00.000Z",
      "2026-10-25T02:00:00.000Z",
    ]);
  });

  it("changes the length, with a minimum and a maximum", () => {
    const present = { startsAt: instantAt(540, "2026-12-31", zone), endsAt: instantAt(600, "2026-12-31", zone) };
    const end = (wall: number, max?: number) =>
      (resized(present, wall, "2026-12-31", zone, zone, max).endsAt.getTime() - present.startsAt.getTime()) /
      60_000;
    expect(end(660)).toBe(120);
    expect(end(300)).toBe(15);
    expect(end(day + 60)).toBe(960);
    expect(end(3 * day, day)).toBe(day);
  });

  it("counts the real hours of a length over a clock change", () => {
    const present = { startsAt: instantAt(60, "2026-10-25", zone), endsAt: instantAt(90, "2026-10-25", zone) };
    const next = resized(present, 240, "2026-10-25", zone, zone);
    expect(next.endsAt.getTime() - next.startsAt.getTime()).toBe(4 * HOUR);
  });
});

describe("moving by days", () => {
  it("keeps the local time and the length over a clock change", () => {
    const draft = draftOf(timed("a", "2026-10-24T09:00", "2026-10-24T10:00"), zone);
    expect(shiftDays(draft, 1)).toMatchObject({
      startDate: "2026-10-25",
      startTime: "09:00",
      endDate: "2026-10-25",
      endTime: "10:00",
    });
  });

  it("keeps the zone of the event", () => {
    const event = timed("a", "2026-03-07T09:00", "2026-03-07T10:00", "America/New_York");
    expect(shiftDays(draftOf(event, zone), 1)).toMatchObject({
      timeZone: "America/New_York",
      startDate: "2026-03-08",
      startTime: "09:00",
      endTime: "10:00",
    });
  });

  it("moves all days of an all-day event", () => {
    expect(shiftDays(draftOf(allDay("a", "2026-12-30", "2027-01-01"), zone), -2)).toMatchObject({
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });
  });
});

import { describe, expect, it } from "vitest";

import {
  axisMinute,
  carried,
  instantAt,
  movedStart,
  plannedStart,
  resized,
  sentStart,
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

describe("a start as it is sent", () => {
  // New York repeats 01:00 to 02:00 on 1 November 2026.
  const ny = "America/New_York";
  const second = new Date("2026-11-01T06:30:00Z");

  it("takes the first pass of a repeated hour, but keeps the present one", () => {
    expect(iso(sentStart(second, new Date("2026-11-01T14:00:00Z"), ny))).toBe("2026-11-01T05:30:00.000Z");
    expect(sentStart(second, second, ny)).toBe(second);
  });
});

describe("local times by days over midnight", () => {
  const night = (from: string, to: string) => draftOf(timed("a", from, to), zone);
  const times = { startTime: "22:00", endTime: "06:00" };

  it.each([
    ["spring", "2026-03-27", "2026-03-28", "2026-03-29"],
    ["autumn", "2026-10-23", "2026-10-24", "2026-10-25"],
  ])("keeps both times of an event in %s, and the length of a block", (_, day1, day2, day3) => {
    const draft = night(`${day1}T22:00`, `${day2}T06:00`);
    expect(shiftDays(draft, 1)).toMatchObject({ startDate: day2, endDate: day3, ...times });
    const block = shiftDays(draft, 1, undefined, true);
    expect(block).toMatchObject({ startDate: day2, startTime: "22:00", endDate: day3 });
    expect(block.endTime).toBe(day3 === "2026-03-29" ? "07:00" : "05:00");
  });

  it("keeps the length if a clock change leaves no such times", () => {
    // From the first 02:30 to the second 02:15, 45 minutes.
    const event = timed("a", "2026-10-25T00:30Z", "2026-10-25T01:15Z");
    const present = { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
    expect(shiftDays(draftOf(event, zone), 1, present)).toMatchObject({ startTime: "02:30", endTime: "03:15" });
  });
});

describe("what a drag carries to the series", () => {
  const draft = (from: string, to: string) => draftOf(timed("a", from, to), zone);
  const series = draft("2026-12-23T10:00", "2026-12-23T11:00");
  const before = draft("2026-12-30T23:00", "2026-12-30T23:30");

  it("shifts over midnight and keeps the length of the series", () => {
    expect(carried(before, draft("2026-12-31T00:00", "2026-12-31T00:30"), series, false)).toMatchObject({
      startDate: "2026-12-23",
      startTime: "11:00",
      endTime: "12:00",
    });
  });

  it("is nothing between all day and timed, or without a length left", () => {
    const whole = draftOf(allDay("a", "2026-12-30"), zone);
    expect(carried(whole, whole, series, false)).toBeNull();
    expect(carried(series, series, whole, false)).toBeNull();
    const long = draft("2026-12-30T10:00", "2026-12-30T14:00");
    expect(carried(long, draft("2026-12-30T10:00", "2026-12-30T11:00"), series, true)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import { capColumns, layoutDay } from "./layout";
import { allDay, timed } from "./test-events";

const zone = "Europe/Berlin";
const day = "2027-03-01";
const at = (id: string, from: string, to: string) =>
  timed(id, `${day}T${from}`, `${day}T${to}`);
const boxes = (pieces: ReturnType<typeof layoutDay>) =>
  pieces.map((p) => [p.event.id, p.start, p.end, p.column, p.columns]);

describe("layoutDay", () => {
  it("shares the width in a chain of overlaps, and not beyond it", () => {
    const events = [
      at("c", "10:30", "12:00"),
      at("a", "09:00", "10:00"),
      at("b", "09:30", "11:00"),
      at("d", "12:00", "13:00"),
    ];
    expect(boxes(layoutDay(events, day, zone))).toEqual([
      ["a", 540, 600, 0, 2],
      ["b", 570, 660, 1, 2],
      ["c", 630, 720, 0, 2],
      ["d", 720, 780, 0, 1],
    ]);
  });

  it("orders equal starts by length, then ID", () => {
    const events = [at("b", "09:00", "10:00"), at("c", "09:00", "11:00"), at("a", "09:00", "10:00")];
    expect(boxes(layoutDay(events, day, zone))).toEqual([
      ["c", 540, 660, 0, 3],
      ["a", 540, 600, 1, 3],
      ["b", 540, 600, 2, 3],
    ]);
  });

  it("counts short events as 30 minutes, inside the axis", () => {
    const events = [at("zero", "09:00", "09:00"), at("next", "09:15", "10:00"), at("late", "23:50", "23:55")];
    expect(boxes(layoutDay(events, day, zone))).toEqual([
      ["zero", 540, 570, 0, 2],
      ["next", 555, 600, 1, 2],
      ["late", 1410, 1440, 0, 1],
    ]);
  });

  it("cuts an event at midnight into two pieces", () => {
    const events = [timed("night", "2026-12-31T23:00", "2027-01-01T01:30")];
    expect(layoutDay(events, "2026-12-31", zone)).toMatchObject([
      { start: 1380, end: 1440, continuesBefore: false, continuesAfter: true },
    ]);
    expect(layoutDay(events, "2027-01-01", zone)).toMatchObject([
      { start: 0, end: 90, continuesBefore: true, continuesAfter: false },
    ]);
    expect(layoutDay(events, "2027-01-02", zone)).toEqual([]);
  });

  it("does not reach the next day with an end at midnight", () => {
    const events = [timed("evening", "2027-03-01T22:00", "2027-03-02T00:00")];
    expect(layoutDay(events, day, zone)).toMatchObject([
      { start: 1320, end: 1440, continuesAfter: false },
    ]);
    expect(layoutDay(events, "2027-03-02", zone)).toEqual([]);
  });

  it("leaves all-day events and those of 24 hours to the row", () => {
    const events = [allDay("day", day), timed("long", `${day}T09:00`, "2027-03-02T09:00")];
    expect(layoutDay(events, day, zone)).toEqual([]);
  });

  it("uses the wall clock on days with a clock change", () => {
    const spring = [timed("s", "2027-03-28T01:00", "2027-03-28T04:00")];
    expect(layoutDay(spring, "2027-03-28", zone)).toMatchObject([{ start: 60, end: 240 }]);
    // 02:50 summer time to 02:10 winter time, 20 minutes later.
    const autumn = [timed("a", "2027-10-31T00:50Z", "2027-10-31T01:10Z")];
    expect(layoutDay(autumn, "2027-10-31", zone)).toMatchObject([{ start: 170, end: 200 }]);
    // The same instants in a zone without clock changes.
    expect(layoutDay(autumn, "2027-10-31", "UTC")).toMatchObject([{ start: 50, end: 80 }]);
    expect(layoutDay(autumn, "2027-10-31", "Asia/Tokyo")).toMatchObject([{ start: 590, end: 620 }]);
  });
});

describe("capColumns", () => {
  const overlapping = (ids: string[]) => ids.map((id) => at(id, "09:00", "10:00"));

  it("leaves three columns as they are", () => {
    const pieces = layoutDay(overlapping(["a", "b", "c"]), day, zone);
    expect(capColumns(pieces)).toEqual({ shown: pieces, rest: [] });
  });

  it("shows two of a larger group and counts the others, per group", () => {
    const events = [
      ...overlapping(["a", "b", "c"]),
      at("d", "09:30", "11:00"),
      at("e", "12:00", "13:00"),
    ];
    const { shown, rest } = capColumns(layoutDay(events, day, zone));
    expect(boxes(shown)).toEqual([
      ["a", 540, 600, 0, 3],
      ["b", 540, 600, 1, 3],
      ["e", 720, 780, 0, 1],
    ]);
    expect(rest).toEqual([{ start: 540, end: 660, column: 2, columns: 3, count: 2 }]);
  });
});

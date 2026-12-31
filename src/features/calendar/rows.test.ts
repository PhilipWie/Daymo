import { describe, expect, it } from "vitest";

import { viewDays } from "./address";
import { dayItems, eventDays, layoutBars } from "./rows";
import { allDay, dueTask, timed } from "./test-events";

const zone = "Europe/Berlin";
const week = viewDays("week", "2026-12-31");

describe("layoutBars", () => {
  it("puts bars over their days, in as few rows as possible", () => {
    const events = [
      allDay("newyear", "2027-01-01"),
      allDay("before", "2026-12-20", "2026-12-29"),
      allDay("over", "2026-12-30", "2027-01-10"),
      timed("long", "2026-12-28T12:00", "2026-12-29T12:00"),
      allDay("outside", "2027-01-04"),
      timed("short", "2026-12-28T12:00", "2026-12-28T13:00"),
    ];
    expect(
      layoutBars(events, week, zone).map((b) => [
        b.event.id,
        b.row,
        b.column,
        b.span,
        b.continuesBefore,
        b.continuesAfter,
      ]),
    ).toEqual([
      ["before", 0, 0, 2, true, false],
      ["long", 1, 0, 2, false, false],
      ["over", 0, 2, 5, false, true],
      ["newyear", 1, 4, 1, false, false],
    ]);
  });

  it("orders equal starts by length, then ID", () => {
    const events = [
      allDay("b", "2026-12-28"),
      allDay("c", "2026-12-28", "2026-12-29"),
      allDay("a", "2026-12-28"),
    ];
    expect(layoutBars(events, week, zone).map((b) => b.event.id)).toEqual(["c", "a", "b"]);
  });
});

describe("eventDays", () => {
  it("takes the days of the display zone, and no day for an end at midnight", () => {
    const night = timed("n", "2026-12-31T23:00", "2027-01-01T00:00");
    expect(eventDays(night, zone)).toEqual({ first: "2026-12-31", last: "2026-12-31" });
    expect(eventDays(night, "Asia/Tokyo")).toEqual({ first: "2027-01-01", last: "2027-01-01" });
    const atMidnight = timed("z", "2027-01-01T00:00", "2027-01-01T00:00");
    expect(eventDays(atMidnight, zone)).toEqual({ first: "2027-01-01", last: "2027-01-01" });
  });
});

describe("dayItems", () => {
  it("lists bars, then timed events by start, then tasks", () => {
    const events = [
      timed("noon", "2027-01-01T12:00", "2027-01-01T13:00"),
      timed("night", "2026-12-31T23:00", "2027-01-01T01:00"),
      allDay("day", "2027-01-01"),
    ];
    const tasks = [dueTask("task", "2027-01-01"), dueTask("other", "2027-01-02")];
    const [first, second] = dayItems(events, tasks, ["2026-12-31", "2027-01-01"], zone);
    const ids = (items: NonNullable<typeof first>["items"]) =>
      items.map((item) => (item.kind === "task" ? item.task.id : item.event.id));
    expect(ids(first!.items)).toEqual(["night"]);
    expect(ids(second!.items)).toEqual(["day", "night", "noon", "task"]);
    expect(second!.items[1]).toMatchObject({ kind: "timed", continuesBefore: true });
  });
});

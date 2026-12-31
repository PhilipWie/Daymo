import { describe, expect, it } from "vitest";

import { isOverdue } from "./due-date";
import { overdueRange, type OverdueRange } from "./overdue-range";

/** Whether a task due at this wall time is overdue at the instant. */
function passed(wall: string, now: string, timeZone = "Europe/Berlin") {
  const at = `${wall}:00.000`;
  return overdueRange(new Date(now), timeZone)!.times.some(
    ({ from, before }) => (!from || at >= from) && at < before,
  );
}

describe("overdueRange", () => {
  it("has the date of today in the time zone", () => {
    const now = new Date("2027-03-01T23:30:00Z");
    expect(overdueRange(now, "Europe/Berlin")!.today).toBe("2027-03-02");
    expect(overdueRange(now, "America/New_York")!.today).toBe("2027-03-01");
  });

  it("passes a time only once its instant is over", () => {
    expect(passed("2027-03-01T12:00", "2027-03-01T11:00:00Z")).toBe(false);
    expect(passed("2027-03-01T12:00", "2027-03-01T11:00:00.001Z")).toBe(true);
  });

  // Berlin skips 02:00 to 03:00 on 2027-03-28 at 01:00 UTC.
  it.each([
    ["2027-03-28T01:59", "2027-03-28T00:59:30Z", true],
    // Skipped, so it is 03:30, which is 01:30 UTC.
    ["2027-03-28T02:30", "2027-03-28T01:15:00Z", false],
    ["2027-03-28T02:30", "2027-03-28T01:30:00Z", false],
    ["2027-03-28T02:30", "2027-03-28T01:30:01Z", true],
    // Later on the wall clock than 02:30, but earlier in time.
    ["2027-03-28T03:10", "2027-03-28T01:15:00Z", true],
    ["2027-03-28T03:20", "2027-03-28T01:15:00Z", false],
  ])("reads %s in the skipped hour at %s", (wall, now, expected) => {
    expect(passed(wall, now)).toBe(expected);
  });

  // Berlin repeats 02:00 to 03:00 on 2027-10-31 at 01:00 UTC.
  it.each([
    // 02:30 first is 00:30 UTC.
    ["2027-10-31T02:30", "2027-10-31T00:30:00Z", false],
    ["2027-10-31T02:30", "2027-10-31T00:30:01Z", true],
    // The clock is at 02:10 again, but 02:30 was already.
    ["2027-10-31T02:30", "2027-10-31T01:10:00Z", true],
    ["2027-10-31T02:59", "2027-10-31T01:00:00Z", true],
    // 03:00 only comes at 02:00 UTC.
    ["2027-10-31T03:00", "2027-10-31T01:59:00Z", false],
    ["2027-10-31T03:00", "2027-10-31T02:00:01Z", true],
  ])("reads %s in the repeated hour at %s", (wall, now, expected) => {
    expect(passed(wall, now)).toBe(expected);
  });

  // Against the rule of RFC 5545 spelled out: every quarter hour around both
  // changes, also in a zone with a change of half an hour.
  it.each([
    ["Europe/Berlin", "2027-03-28T01:00:00Z", 1, 2],
    ["Europe/Berlin", "2027-10-31T01:00:00Z", 2, 1],
    ["Australia/Lord_Howe", "2027-04-03T15:00:00Z", 11, 10.5],
    ["Australia/Lord_Howe", "2027-10-02T15:30:00Z", 10.5, 11],
  ])("agrees with the rule in %s around %s", (timeZone, change, before, after) => {
    const HOUR = 3_600_000;
    const at = Date.parse(change);
    const instantOf = (wall: number) => {
      const first = wall - before * HOUR;
      const second = wall - after * HOUR;
      if (first < at) return first;
      return second >= at ? second : first;
    };
    for (let now = at - 6 * HOUR; now <= at + 6 * HOUR; now += HOUR / 4) {
      for (let wall = at; wall <= at + 16 * HOUR; wall += HOUR / 4) {
        const text = new Date(wall).toISOString().slice(0, 16);
        expect(passed(text, new Date(now).toISOString(), timeZone), `${text} at ${now}`).toBe(
          instantOf(wall) < now,
        );
      }
    }
  });

  it("is null for an unknown time zone", () => {
    expect(overdueRange(new Date(), "Mars/Olympus")).toBeNull();
  });
});

// The list marks overdue rows with `isOverdue`, the search filters with
// `overdueRange`. Both must say the same.
describe("overdueRange and isOverdue", () => {
  const HOUR = 3_600_000;

  /** As the database compares, see `task-search.ts`. */
  function filtered(range: OverdueRange, dueDate: string, dueTime: string | null) {
    if (!dueTime) return dueDate < range.today;
    const at = `${dueDate}T${dueTime}:00.000`;
    return range.times.some(({ from, before }) => (!from || at >= from) && at < before);
  }

  // Every quarter hour near the change, and some days away.
  const near = [...Array.from({ length: 13 }, (_, i) => (i - 6) / 2), -24, -12, 12, 24];

  it.each([
    ["Europe/Berlin", "2027-03-28T01:00:00Z"],
    ["Europe/Berlin", "2027-10-31T01:00:00Z"],
    ["Europe/Berlin", "2027-06-15T12:00:00Z"],
    ["Australia/Lord_Howe", "2027-04-03T15:00:00Z"],
    ["Australia/Lord_Howe", "2027-10-02T15:30:00Z"],
    // Changes at midnight, so a day starts twice or not at midnight.
    ["America/Santiago", "2027-04-04T03:00:00Z"],
    ["America/Santiago", "2027-09-05T04:00:00Z"],
    ["Asia/Kolkata", "2027-01-01T00:00:00Z"],
    ["UTC", "2028-02-29T00:00:00Z"],
  ])("agree in %s around %s", (timeZone, change) => {
    const at = Date.parse(change);
    const differing: string[] = [];
    for (const step of near) {
      // Also just after a full minute.
      for (const now of [new Date(at + step * HOUR), new Date(at + step * HOUR + 1)]) {
        const range = overdueRange(now, timeZone)!;
        for (const hours of near) {
          // Wall clock times, which the offset of the zone moves against `now`.
          for (const offset of [-11, -0.25, 0, 0.25, 2, 12]) {
            const wall = new Date(at + (hours + offset) * HOUR).toISOString();
            const dueDate = wall.slice(0, 10);
            const dueTime = hours % 12 === 0 ? null : wall.slice(11, 16);
            const expected = isOverdue({ dueDate, dueTime }, now, timeZone);
            if (filtered(range, dueDate, dueTime) !== expected) {
              differing.push(`${dueDate} ${dueTime} at ${now.toISOString()}: ${expected}`);
            }
          }
        }
      }
    }
    expect(differing.slice(0, 5)).toEqual([]);
  }, 60_000);
});

import { describe, expect, it } from "vitest";

import { datesIn, isDateOfSeries, lastMissed, nextDate, shownDate, type Series } from "./series";

// Fridays from 2027-01-01.
const weekly: Series = {
  rule: "FREQ=WEEKLY",
  start: "2027-01-01",
  dueDate: "2027-01-08",
  skippedDates: ["2027-01-22"],
  doneBefore: null,
};

describe("dates of a series", () => {
  it("says which are open, missed, done or left out", () => {
    expect(datesIn(weekly, "2027-01-01", "2027-01-31", "2027-01-16")).toEqual([
      { date: "2027-01-01", state: "missed", overdue: false },
      { date: "2027-01-08", state: "missed", overdue: true },
      { date: "2027-01-15", state: "missed", overdue: true },
      { date: "2027-01-29", state: "open", overdue: false },
    ]);
  });

  it("counts those before `doneBefore` as done", () => {
    const series = { ...weekly, doneBefore: "2027-01-15" };
    expect(datesIn(series, "2027-01-08", "2027-01-15", "2027-01-16").map((d) => d.state)).toEqual([
      "done",
      "missed",
    ]);
  });

  it("shows what is done and was missed of a completed series", () => {
    const series = { ...weekly, completed: true };
    expect(datesIn(series, "2027-01-01", "2027-03-01", "2027-01-16")).toEqual([
      { date: "2027-01-01", state: "missed", overdue: false },
      { date: "2027-01-08", state: "done", overdue: false },
    ]);
    expect(lastMissed(series, "2027-01-16")).toBeNull();
  });

  it("finds the next, the last missed and the shown date", () => {
    expect(nextDate(weekly, "2027-01-16")).toBe("2027-01-29");
    expect(lastMissed(weekly, "2027-01-30")).toBe("2027-01-29");
    expect(lastMissed(weekly, "2027-01-08")).toBeNull();
    expect(shownDate(weekly, "2027-01-16")).toBe("2027-01-15");
    expect(shownDate(weekly, "2027-01-03")).toBe("2027-01-08");
  });

  it("has a first open date that the rule does not have", () => {
    const series = { ...weekly, dueDate: "2027-01-10" };
    expect(isDateOfSeries(series, "2027-01-10")).toBe(true);
    expect(isDateOfSeries(series, "2027-01-11")).toBe(false);
    expect(nextDate(series, "2027-01-09")).toBe("2027-01-10");
  });

  it("ends with the rule", () => {
    const series = { ...weekly, rule: "FREQ=WEEKLY;COUNT=2", skippedDates: [] };
    expect(nextDate(series, "2027-01-09")).toBeNull();
    expect(shownDate(series, "2028-01-01")).toBe("2027-01-08");
  });

  it("keeps calendar days across the change of the clocks", () => {
    const daily = { ...weekly, rule: "FREQ=DAILY", skippedDates: [] };
    expect(datesIn(daily, "2027-03-27", "2027-03-29", "2027-01-01").map((d) => d.date)).toEqual([
      "2027-03-27",
      "2027-03-28",
      "2027-03-29",
    ]);
  });

  it("stays fast for a daily series of many years", () => {
    const old: Series = {
      rule: "FREQ=DAILY",
      start: "2000-01-01",
      dueDate: "2000-01-01",
      skippedDates: [],
      doneBefore: null,
    };
    const started = performance.now();
    expect(datesIn(old, "2027-01-01", "2027-02-11", "2027-01-02")).toHaveLength(42);
    expect(lastMissed(old, "2027-01-02")).toBe("2027-01-01");
    // Generous: it is milliseconds, and a slow machine must not fail this.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

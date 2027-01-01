import { describe, expect, it } from "vitest";

import { calendarAddress, loadRange, parseAddress, stepDate, viewDays } from "./address";

const today = "2026-12-31";

describe("parseAddress", () => {
  it("reads the view and the date", () => {
    expect(parseAddress(new URLSearchParams("view=month&date=2027-02-01"), today)).toEqual({
      view: "month",
      date: "2027-02-01",
    });
    expect(parseAddress({ view: "day", date: ["2027-02-01"] }, today)).toEqual({
      view: "day",
      date: "2027-02-01",
    });
  });

  it.each([
    "",
    "view=year&date=2027-02-29",
    "view=day&view=week&date=2027-01-01&date=2027-01-02",
    "view=&date=1899-12-31",
    "date=3000-01-01",
    "date=99999-01-01",
    "date=tomorrow",
  ])("falls back for %j", (query) => {
    expect(parseAddress(new URLSearchParams(query), today)).toEqual({ view: null, date: today });
  });

  it("builds addresses", () => {
    expect(calendarAddress({ view: null })).toBe("/calendar");
    expect(calendarAddress({ view: "week" })).toBe("/calendar?view=week");
    expect(calendarAddress({ view: "day", date: today })).toBe(
      "/calendar?view=day&date=2026-12-31",
    );
  });
});

describe("viewDays and loadRange", () => {
  it("starts the week on Monday, over the turn of the year", () => {
    const week = viewDays("week", "2027-01-03");
    expect(week).toHaveLength(7);
    expect([week[0], week[6]]).toEqual(["2026-12-28", "2027-01-03"]);
    expect(viewDays("day", today)).toEqual([today]);
  });

  it.each([
    ["2027-02-15", 28, "2027-02-01", "2027-02-28"],
    ["2028-02-29", 35, "2028-01-31", "2028-03-05"],
    ["2026-12-31", 35, "2026-11-30", "2027-01-03"],
    ["2027-08-01", 42, "2027-07-26", "2027-09-05"],
  ])("shows the month of %s in whole weeks", (date, length, first, last) => {
    const days = viewDays("month", date);
    expect([days.length, days[0], days.at(-1)]).toEqual([length, first, last]);
  });

  it("loads the week without a view, and nothing beyond the last year", () => {
    expect(loadRange({ view: null, date: today })).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(loadRange({ view: "day", date: today })).toEqual({ from: today, to: today });
    expect(loadRange({ view: "month", date: "2999-12-31" }).to).toBe("2999-12-31");
  });
});

describe("stepDate", () => {
  it("moves by day, week and month", () => {
    expect(stepDate("day", today, 1)).toBe("2027-01-01");
    expect(stepDate("week", "2027-01-01", -1)).toBe("2026-12-25");
    expect(stepDate("month", today, 1)).toBe("2027-01-31");
    expect(stepDate("month", "2027-01-31", 1)).toBe("2027-02-28");
    expect(stepDate("month", "2028-03-31", -1)).toBe("2028-02-29");
    expect(stepDate("month", "2027-01-15", -1)).toBe("2026-12-15");
  });

  it("stays within the years that can be read", () => {
    expect(stepDate("day", "1900-01-01", -1)).toBe("1900-01-01");
    expect(stepDate("month", "2999-12-05", 1)).toBe("2999-12-31");
  });
});

describe("the view of three days", () => {
  it("is read from the address and built into it", () => {
    expect(parseAddress(new URLSearchParams("view=3days&date=2027-02-01"), today)).toEqual({
      view: "3days",
      date: "2027-02-01",
    });
    expect(calendarAddress({ view: "3days", date: today })).toBe(
      "/calendar?view=3days&date=2026-12-31",
    );
  });

  it("starts at the chosen day, over the turn of the month and year", () => {
    expect(viewDays("3days", today)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(viewDays("3days", "2028-02-28")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(loadRange({ view: "3days", date: today })).toEqual({ from: today, to: "2027-01-02" });
  });

  it("steps by three days, and stays within the years that can be read", () => {
    expect(stepDate("3days", today, 1)).toBe("2027-01-03");
    expect(stepDate("3days", "2027-01-02", -1)).toBe("2026-12-30");
    expect(stepDate("3days", "1900-01-02", -1)).toBe("1900-01-01");
    expect(stepDate("3days", "2999-12-31", 1)).toBe("2999-12-31");
    expect(loadRange({ view: "3days", date: "2999-12-31" })).toEqual({
      from: "2999-12-31",
      to: "2999-12-31",
    });
  });
});

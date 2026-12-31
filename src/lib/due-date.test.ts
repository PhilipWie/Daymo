import { describe, expect, it } from "vitest";

import { instantOf, isOverdue, today } from "./due-date";

const at = (iso: string) => new Date(iso);
const berlin = "Europe/Berlin";

describe("today", () => {
  it("is the date in the given zone, also across the date line", () => {
    const noon = at("2030-06-15T11:00:00Z");

    expect(today(noon, "Pacific/Kiritimati")).toBe("2030-06-16");
    expect(today(noon, "Pacific/Pago_Pago")).toBe("2030-06-15");
    expect(today(noon, berlin)).toBe("2030-06-15");
  });

  it("changes at midnight in the zone, not in UTC", () => {
    expect(today(at("2030-01-01T22:59:59Z"), berlin)).toBe("2030-01-01");
    expect(today(at("2030-01-01T23:00:00Z"), berlin)).toBe("2030-01-02");
    expect(today(at("2030-07-01T22:00:00Z"), berlin)).toBe("2030-07-02");
  });
});

describe("today in other zones", () => {
  it.each([
    ["2027-01-01T11:00:00Z", "Pacific/Kiritimati", "2027-01-02"],
    ["2027-01-01T10:59:00Z", "Pacific/Pago_Pago", "2026-12-31"],
    ["2027-03-27T23:30:00Z", "Europe/Berlin", "2027-03-28"],
    ["2027-10-30T22:30:00Z", "Europe/Berlin", "2027-10-31"],
    ["2027-10-31T22:30:00Z", "Europe/Berlin", "2027-10-31"],
    // Unknown: the default zone.
    ["2027-01-01T23:30:00Z", "Mars/Olympus", "2027-01-02"],
  ])("puts %s in %s on %s", (instant, zone, date) => {
    expect(today(at(instant), zone)).toBe(date);
  });
});

describe("instantOf", () => {
  it.each([
    ["winter", "2030-01-15", "09:00", "2030-01-15T08:00:00.000Z"],
    ["summer", "2030-07-15", "09:00:00", "2030-07-15T07:00:00.000Z"],
    // Clocks jump from 02:00 to 03:00 on 31 March 2030.
    ["before the gap", "2030-03-31", "01:59", "2030-03-31T00:59:00.000Z"],
    ["in the gap", "2030-03-31", "02:30", "2030-03-31T01:30:00.000Z"],
    ["after the gap", "2030-03-31", "03:00", "2030-03-31T01:00:00.000Z"],
    // Clocks go back from 03:00 to 02:00 on 27 October 2030.
    ["twice: the first", "2030-10-27", "02:30", "2030-10-27T00:30:00.000Z"],
    ["after the repeat", "2030-10-27", "03:00", "2030-10-27T02:00:00.000Z"],
  ])("handles %s", (_, date, time, expected) => {
    expect(instantOf(date, time, berlin).toISOString()).toBe(expected);
  });
});

describe("instantOf in other zones", () => {
  it.each([
    // Midnight is skipped.
    ["America/Santiago", "2026-09-06", "00:00", "2026-09-06T04:00:00.000Z"],
    ["Africa/Cairo", "2026-04-24", "00:00", "2026-04-23T22:00:00.000Z"],
    // The clock changes by half an hour.
    ["Australia/Lord_Howe", "2026-10-04", "02:15", "2026-10-03T15:45:00.000Z"],
    ["Australia/Lord_Howe", "2026-04-05", "01:45", "2026-04-04T14:45:00.000Z"],
    // Two changes within a month.
    ["Africa/Cairo", "2010-08-11", "00:00", "2010-08-10T22:00:00.000Z"],
  ])("reads %s %s %s", (zone, date, time, expected) => {
    expect(instantOf(date, time, zone).toISOString()).toBe(expected);
  });
});

describe("isOverdue", () => {
  const due = (dueDate: string | null, dueTime: string | null = null) => ({ dueDate, dueTime });

  it("never applies without a date", () => {
    expect(isOverdue(due(null), at("2030-01-01T00:00:00Z"), berlin)).toBe(false);
  });

  it("applies to a date from the next day on", () => {
    const task = due("2030-05-10");

    expect(isOverdue(task, at("2030-05-10T21:59:00Z"), berlin)).toBe(false);
    expect(isOverdue(task, at("2030-05-10T22:00:00Z"), berlin)).toBe(true);
  });

  it("applies to a time once it has passed", () => {
    const task = due("2030-05-10", "14:00:00");

    expect(isOverdue(task, at("2030-05-10T12:00:00Z"), berlin)).toBe(false);
    expect(isOverdue(task, at("2030-05-10T12:01:00Z"), berlin)).toBe(true);
  });

  it("depends on the zone", () => {
    const now = at("2030-05-10T11:00:00Z");

    expect(isOverdue(due("2030-05-10"), now, "Pacific/Kiritimati")).toBe(true);
    expect(isOverdue(due("2030-05-10"), now, "Pacific/Pago_Pago")).toBe(false);
  });

  it("does not stop applying when the clocks go back", () => {
    const task = due("2030-10-27", "02:30");

    // 02:40 summer time, then 02:10 winter time.
    expect(isOverdue(task, at("2030-10-27T00:40:00Z"), berlin)).toBe(true);
    expect(isOverdue(task, at("2030-10-27T01:10:00Z"), berlin)).toBe(true);
  });
});

describe("an unknown time zone", () => {
  it("marks nothing and does not throw", () => {
    const due = { dueDate: "2001-01-01", dueTime: "09:00" };

    expect(isOverdue(due, at("2030-01-01T00:00:00Z"), "Mars/Olympus")).toBe(false);
  });
});

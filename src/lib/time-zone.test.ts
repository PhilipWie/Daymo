import { describe, expect, it } from "vitest";

import {
  defaultTimeZone,
  importantTimeZones,
  parseTimeZone,
  timeZoneOptions,
  isoWithOffset,
} from "./time-zone";

describe("parseTimeZone", () => {
  it.each(["Europe/Berlin", "UTC", "Asia/Kolkata", "America/Argentina/Ushuaia", "Etc/GMT+2"])(
    "accepts %s",
    (name) => {
      expect(parseTimeZone(name)).toBe(name);
    },
  );

  it("corrects the case", () => {
    expect(parseTimeZone("europe/berlin")).toBe("Europe/Berlin");
  });

  it.each(["", "+01:00", "Mars/Olympus", "Europe/Berlin ", "x".repeat(200), 1, null, undefined])(
    "rejects %j",
    (value) => {
      expect(parseTimeZone(value)).toBeNull();
    },
  );
});

const winter = new Date("2026-01-15T12:00:00Z");
const summer = new Date("2026-07-15T12:00:00Z");
const options = (current: string, at = winter) => timeZoneOptions(current, at, (zone) => zone, "de");
const label = (zone: string, at: Date) =>
  options(zone, at).find((option) => option.value === zone)!.label;

describe("the important time zones", () => {
  it("are 24 different ones that pass the check of the setting", () => {
    expect(new Set(importantTimeZones).size).toBe(24);
    expect(importantTimeZones.filter((name) => parseTimeZone(name) !== name)).toEqual([]);
    expect(importantTimeZones).toContain(defaultTimeZone);
  });

  it("add the stored one once, if it is another", () => {
    expect(options("Europe/Berlin")).toHaveLength(24);
    const more = options("Asia/Kathmandu");
    expect(more).toHaveLength(25);
    expect(label("Asia/Kathmandu", winter)).toBe("Asia/Kathmandu (UTC+5:45)");
    expect(label("America/Argentina/Buenos_Aires", winter)).toBe(
      "America/Argentina/Buenos Aires (UTC-3)",
    );
  });

  it("are sorted by their offset and then by name", () => {
    const values = options("Europe/Berlin").map((option) => option.value);
    expect(values[0]).toBe("Pacific/Honolulu");
    expect(values.at(-1)).toBe("Pacific/Auckland");
    // Both at UTC+0 in winter.
    expect(values.indexOf("UTC")).toBe(values.indexOf("Europe/London") + 1);
  });

  it.each([
    ["Europe/Berlin", "UTC+1", "UTC+2"],
    ["Europe/London", "UTC+0", "UTC+1"],
    ["America/New_York", "UTC-5", "UTC-4"],
    ["Asia/Kolkata", "UTC+5:30", "UTC+5:30"],
    ["Australia/Sydney", "UTC+11", "UTC+10"],
  ])("show the offset of %s in winter and summer", (zone, cold, warm) => {
    expect(label(zone, winter)).toBe(`${zone} (${cold})`);
    expect(label(zone, summer)).toBe(`${zone} (${warm})`);
  });

  it.each([
    ["Europe/Berlin", "UTC+1"],
    ["UTC", "UTC+0"],
    ["America/New_York", "UTC-5"],
    ["Asia/Kolkata", "UTC+5:30"],
  ])("show the offset of %s at any second", (zone, offset) => {
    for (const time of ["12:00:00.001", "12:00:30.000", "12:00:45.500", "12:00:59.999"]) {
      expect(label(zone, new Date(`2026-01-15T${time}Z`))).toBe(`${zone} (${offset})`);
    }
  });
});

describe("an instant with its offset", () => {
  const instant = new Date("2027-01-15T12:30:45.500Z");

  it.each([
    ["UTC", "2027-01-15T12:30:45+00:00"],
    ["Europe/Berlin", "2027-01-15T13:30:45+01:00"],
    ["America/St_Johns", "2027-01-15T09:00:45-03:30"],
    ["Asia/Kathmandu", "2027-01-15T18:15:45+05:45"],
  ])("is written for %s", (zone, expected) => {
    expect(isoWithOffset(instant, zone)).toBe(expected);
  });
});

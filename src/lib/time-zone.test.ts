import { describe, expect, it } from "vitest";

import { defaultTimeZone, parseTimeZone, timeZoneNames } from "./time-zone";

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

describe("timeZoneNames", () => {
  it("has the default, UTC and the current value once", () => {
    const names = timeZoneNames("Asia/Kolkata");

    for (const name of [defaultTimeZone, "UTC", "Asia/Kolkata"]) {
      expect(names.filter((found) => found === name)).toHaveLength(1);
    }
  });
});

describe("every zone that can be chosen", () => {
  it("passes the check of the setting", () => {
    const names = timeZoneNames(defaultTimeZone);

    expect(names.length).toBeGreaterThan(300);
    expect(names.filter((name) => parseTimeZone(name) !== name)).toEqual([]);
  });
});

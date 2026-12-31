import { describe, expect, it } from "vitest";

import { newEventAt, openingHour } from "./opening";
import { timed } from "./test-events";

const zone = "Europe/Berlin";
const days = ["2027-03-01", "2027-03-02"];
const elsewhere = new Date("2027-05-01T10:00:00Z");

describe("openingHour", () => {
  it("is one hour before now if today is shown", () => {
    expect(openingHour([], days, zone, new Date("2027-03-01T13:30:00Z"))).toBe(13);
    expect(openingHour([], days, zone, new Date("2027-02-28T23:30:00Z"))).toBe(0);
  });

  it("is else one hour before the earliest start, not counting the night before", () => {
    const events = [
      timed("night", "2027-02-28T23:00", "2027-03-01T01:00"),
      timed("late", "2027-03-01T14:00", "2027-03-01T15:00"),
      timed("early", "2027-03-02T09:30", "2027-03-02T10:00"),
    ];
    expect(openingHour(events, days, zone, elsewhere)).toBe(8);
  });

  it("is else 7", () => {
    expect(openingHour([], days, zone, elsewhere)).toBe(7);
  });
});

describe("newEventAt", () => {
  it("is now for an address without a date, also right after midnight", () => {
    expect(newEventAt("day", "2027-03-01", "2027-03-02", true)).toBe("now");
  });
});

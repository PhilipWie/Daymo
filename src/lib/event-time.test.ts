import { describe, expect, it } from "vitest";

import { eventTimeText, type EventWhen } from "./event-time";

const zone = "Europe/Berlin";
const timed = (start: string, end: string): EventWhen => ({
  allDay: false,
  startsAt: new Date(start),
  endsAt: new Date(end),
});
const days = (startDate: string, endDate: string): EventWhen => ({
  allDay: true,
  startDate,
  endDate,
});
const both = (when: EventWhen, timeZone = zone) =>
  (["de", "en"] as const).map((locale) => eventTimeText(when, { locale, timeZone }));

describe("eventTimeText", () => {
  it("says the date of one day once", () => {
    expect(both(timed("2026-03-12T08:00:00Z", "2026-03-12T09:30:00Z"))).toEqual([
      "12.03.2026, 09:00 – 10:30",
      "12 Mar 2026, 09:00 – 10:30",
    ]);
  });

  it("says both dates over midnight and over several days", () => {
    expect(both(timed("2026-03-12T22:00:00Z", "2026-03-13T00:00:00Z"))).toEqual([
      "12.03.2026, 23:00 – 13.03.2026, 01:00",
      "12 Mar 2026, 23:00 – 13 Mar 2026, 01:00",
    ]);
  });

  it("puts an end at midnight on the next day", () => {
    expect(both(timed("2026-03-12T21:00:00Z", "2026-03-12T23:00:00Z"))).toEqual([
      "12.03.2026, 22:00 – 13.03.2026, 00:00",
      "12 Mar 2026, 22:00 – 13 Mar 2026, 00:00",
    ]);
  });

  it("follows a clock change", () => {
    // In Berlin, 02:00 becomes 03:00 on this night.
    expect(both(timed("2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"))).toEqual([
      "29.03.2026, 01:30 – 03:30",
      "29 Mar 2026, 01:30 – 03:30",
    ]);
  });

  it("stays in the display zone", () => {
    expect(both(timed("2026-03-12T08:00:00Z", "2026-03-12T09:30:00Z"), "Asia/Tokyo")).toEqual([
      "12.03.2026, 17:00 – 18:30",
      "12 Mar 2026, 17:00 – 18:30",
    ]);
  });

  it("says all-day events as days, the same in every zone", () => {
    expect(both(days("2026-03-12", "2026-03-12"), "Pacific/Auckland")).toEqual([
      "12.03.2026",
      "12 Mar 2026",
    ]);
    expect(both(days("2026-03-12", "2026-03-14"))).toEqual([
      "12.03.2026 – 14.03.2026",
      "12 Mar 2026 – 14 Mar 2026",
    ]);
  });
});

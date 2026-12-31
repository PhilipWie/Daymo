import { describe, expect, it } from "vitest";

import { localTimeOf } from "./offset-time";

const berlin = (text: string) => localTimeOf(text, "Europe/Berlin");

describe("localTimeOf", () => {
  it("gives the local time of the zone for a time with an offset", () => {
    expect(berlin("2027-01-05T09:00:00+01:00")).toEqual({ value: "2027-01-05T09:00" });
    expect(berlin("2027-01-05T09:00+01:00")).toEqual({ value: "2027-01-05T09:00" });
    expect(berlin("2027-01-05T08:00:00.000Z")).toEqual({ value: "2027-01-05T09:00" });
    expect(localTimeOf("2027-01-05T09:00:00+01:00", "Asia/Kolkata")).toEqual({
      value: "2027-01-05T13:30",
    });
  });

  it("follows the zone across a clock change", () => {
    expect(berlin("2027-03-27T09:00:00+01:00")).toEqual({ value: "2027-03-27T09:00" });
    expect(berlin("2027-03-29T09:00:00+02:00")).toEqual({ value: "2027-03-29T09:00" });
    // The offset of the other half of the year names another time of day.
    expect(berlin("2027-03-29T09:00:00+01:00")).toEqual({ value: "2027-03-29T10:00" });
  });

  it("takes the first of a repeated hour and refuses the second", () => {
    expect(berlin("2027-10-31T02:30:00+02:00")).toEqual({ value: "2027-10-31T02:30" });
    expect(berlin("2027-10-31T02:30:00+01:00")).toEqual({ problem: "repeated" });
  });

  it("refuses seconds", () => {
    expect(berlin("2027-01-05T09:00:30+01:00")).toEqual({ problem: "seconds" });
    expect(berlin("2027-01-05T09:00:00.5+01:00")).toEqual({ problem: "seconds" });
  });

  it("leaves everything else as it is", () => {
    for (const text of [
      "2027-01-05T09:00",
      "2027-01-05",
      "tomorrow",
      "2027-02-30T09:00:00+01:00",
      "2027-01-05T09:00:00+99:00",
      "0000-01-01T00:00:00+01:00",
      "0999-06-01T09:00:00Z",
      "9999-12-31T23:59:00-12:00",
    ]) {
      expect(berlin(text)).toEqual({ value: text });
    }
  });
});

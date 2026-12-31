import { describe, expect, it } from "vitest";

import { freeSlots } from "./free-slots";
import { isoWithOffset } from "./time-zone";

type Options = Partial<Parameters<typeof freeSlots>[0]>;

const at = (start: string, end: string) => ({ start: new Date(start), end: new Date(end) });

/** The slots as local times with their minutes. In UTC, long before the days, by default. */
function slots(options: Options = {}) {
  const given = {
    days: ["2027-05-03"],
    timeZone: "UTC",
    workStart: "08:00",
    workEnd: "18:00",
    minMinutes: 30,
    busy: [],
    now: new Date("2027-01-01T00:00:00Z"),
    ...options,
  };
  return freeSlots(given).map(({ start, end, minutes }) => [
    isoWithOffset(start, given.timeZone),
    isoWithOffset(end, given.timeZone),
    minutes,
  ]);
}

const hours = (options: Options) =>
  slots(options).map(([start, end]) => `${String(start).slice(11, 16)}-${String(end).slice(11, 16)}`);

const busy = (...times: [string, string][]) =>
  times.map(([start, end]) => at(`2027-05-03T${start}:00Z`, `2027-05-03T${end}:00Z`));

describe("free slots", () => {
  it("takes the working hours of each day as they are when nothing is busy", () => {
    expect(slots({ days: ["2027-05-03", "2027-05-04"] })).toEqual([
      ["2027-05-03T08:00:00+00:00", "2027-05-03T18:00:00+00:00", 600],
      ["2027-05-04T08:00:00+00:00", "2027-05-04T18:00:00+00:00", 600],
    ]);
  });

  it("leaves out what overlaps, touches or lies inside another entry", () => {
    const taken = busy(
      ["12:00", "13:00"],
      ["09:00", "11:00"],
      ["09:30", "10:00"],
      ["10:30", "11:30"],
      ["13:00", "14:00"],
      ["15:00", "15:00"],
    );
    expect(hours({ busy: taken })).toEqual(["08:00-09:00", "11:30-12:00", "14:00-18:00"]);
  });

  it("cuts entries at the borders of the working hours", () => {
    const taken = busy(["06:00", "08:30"], ["17:00", "20:00"], ["20:00", "21:00"]);
    expect(hours({ busy: taken })).toEqual(["08:30-17:00"]);
    expect(hours({ busy: busy(["07:00", "08:00"], ["18:00", "19:00"]) })).toEqual(["08:00-18:00"]);
    expect(hours({ busy: busy(["07:00", "19:00"]) })).toEqual([]);
  });

  it("keeps a slot of the minimum length and drops a shorter one", () => {
    const taken = busy(["08:30", "09:00"], ["09:29", "18:00"]);
    expect(hours({ busy: taken })).toEqual(["08:00-08:30"]);
    expect(hours({ busy: taken, minMinutes: 29 })).toEqual(["08:00-08:30", "09:00-09:29"]);
    expect(hours({ busy: taken, minMinutes: 31 })).toEqual([]);
  });

  it("handles entries over midnight and longer than a day", () => {
    const days = ["2027-05-03", "2027-05-04", "2027-05-05", "2027-05-06"];
    const taken = [
      at("2027-05-03T17:00:00Z", "2027-05-04T09:00:00Z"),
      at("2027-05-04T12:00:00Z", "2027-05-06T10:00:00Z"),
    ];
    expect(slots({ days, busy: taken }).map(([start, , minutes]) => [start, minutes])).toEqual([
      ["2027-05-03T08:00:00+00:00", 540],
      ["2027-05-04T09:00:00+00:00", 180],
      ["2027-05-06T10:00:00+00:00", 480],
    ]);
  });

  it("goes to the end of the day with 24:00, and not into the next one", () => {
    const options = { days: ["2027-05-03", "2027-05-04"], workStart: "00:00", workEnd: "24:00" };
    expect(slots(options).map(([, end, minutes]) => [end, minutes])).toEqual([
      ["2027-05-04T00:00:00+00:00", 1440],
      ["2027-05-05T00:00:00+00:00", 1440],
    ]);
  });

  it.each([
    ["spring", "2027-03-28", 23 * 60, "+01:00", "+02:00"],
    ["autumn", "2027-10-31", 25 * 60, "+02:00", "+01:00"],
  ])("counts real minutes when the clock changes in %s", (_, day, minutes, before, after) => {
    const next = day === "2027-03-28" ? "2027-03-29" : "2027-11-01";
    const options = { days: [day], timeZone: "Europe/Berlin" };
    expect(slots({ ...options, workStart: "00:00", workEnd: "24:00" })).toEqual([
      [`${day}T00:00:00${before}`, `${next}T00:00:00${after}`, minutes],
    ]);
    // By day the hours are as on any other.
    expect(slots(options)).toEqual([[`${day}T08:00:00${after}`, `${day}T18:00:00${after}`, 600]]);
  });

  it("has no slot in an hour that is skipped", () => {
    const options = { days: ["2027-03-28"], timeZone: "Europe/Berlin", minMinutes: 1 };
    expect(slots({ ...options, workStart: "02:00", workEnd: "03:00" })).toEqual([]);
  });

  it("works in a zone with an offset of 45 minutes, and one with a change of 30", () => {
    expect(slots({ timeZone: "Asia/Kathmandu" })).toEqual([
      ["2027-05-03T08:00:00+05:45", "2027-05-03T18:00:00+05:45", 600],
    ]);
    const options = { days: ["2027-10-03"], timeZone: "Australia/Lord_Howe" };
    expect(slots({ ...options, workStart: "00:00", workEnd: "24:00" })).toEqual([
      ["2027-10-03T00:00:00+10:30", "2027-10-04T00:00:00+11:00", 23.5 * 60],
    ]);
  });

  it("starts today at the next 5 minutes and leaves the past out", () => {
    const days = ["2027-05-02", "2027-05-03"];
    const from = (now: string) => hours({ days, now: new Date(now) });

    expect(from("2027-05-03T10:02:30Z")).toEqual(["10:05-18:00"]);
    expect(from("2027-05-03T10:05:00Z")).toEqual(["10:05-18:00"]);
    expect(from("2027-05-03T07:00:00Z")).toEqual(["08:00-18:00"]);
    expect(from("2027-05-03T17:31:00Z")).toEqual([]);
  });
});

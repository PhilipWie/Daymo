import { describe, expect, it } from "vitest";

import { blockDraft, blockTimes, checkBlock, newBlockDraft } from "./draft";

const zone = "Europe/Berlin";
// Thursday, 31 December 2026, 14:00 in Berlin.
const now = new Date("2026-12-31T13:00:00Z");

describe("newBlockDraft", () => {
  it("starts at the next full half hour with 30 minutes", () => {
    expect(newBlockDraft(null, zone, {}, now)).toEqual({ day: "2026-12-31", time: "14:30", minutes: "30" });
    expect(newBlockDraft(null, zone, {}, new Date("2026-12-31T13:29:00Z")).time).toBe("14:30");
  });

  it("takes the estimate, as far as a block can be that long", () => {
    expect(newBlockDraft(90, zone, {}, now).minutes).toBe("90");
    expect(newBlockDraft(5000, zone, {}, now).minutes).toBe("1440");
  });

  it("goes over to the next day after the last half hour", () => {
    expect(newBlockDraft(null, zone, {}, new Date("2026-12-31T22:45:00Z"))).toMatchObject({
      day: "2027-01-01",
      time: "00:00",
    });
  });

  it("takes the day and time of the place that it was opened from", () => {
    expect(newBlockDraft(null, zone, { day: "2027-01-04" }, now)).toMatchObject({
      day: "2027-01-04",
      time: "09:00",
    });
    expect(newBlockDraft(null, zone, { day: "2027-01-04", minute: 615 }, now).time).toBe("10:15");
    expect(newBlockDraft(null, zone, { day: "2026-12-31" }, now).time).toBe("14:30");
  });
});

describe("blockTimes", () => {
  const times = (day: string, time: string, minutes: string) =>
    blockTimes({ day, time, minutes }, zone);

  it("lasts as long as it says over a clock change", () => {
    // The clock goes from 02:00 to 03:00.
    expect(times("2027-03-28", "01:30", "60")).toEqual({
      startsAt: "2027-03-28T00:30:00.000Z",
      endsAt: "2027-03-28T01:30:00.000Z",
    });
    // And back from 03:00 to 02:00.
    expect(times("2027-10-31", "01:30", "120")!.endsAt).toBe("2027-10-31T01:30:00.000Z");
  });

  it("keeps the instant of a start in the second of an hour that exists twice", () => {
    const present = { startsAt: "2027-10-31T01:30:00.000Z", endsAt: "2027-10-31T02:00:00.000Z" };
    const draft = blockDraft(present, zone);
    expect(draft).toEqual({ day: "2027-10-31", time: "02:30", minutes: "30" });
    expect(blockTimes(draft, zone, present)).toEqual(present);
  });

  it("names what cannot be sent", () => {
    expect(checkBlock({ day: "", time: "", minutes: "0" })).toEqual(["day", "time", "minutes"]);
    expect(checkBlock({ day: "2027-01-01", time: "10:00", minutes: "1.5" })).toEqual(["minutes"]);
    expect(checkBlock({ day: "2027-01-01", time: "10:00", minutes: "1441" })).toEqual(["minutes"]);
    expect(times("2027-01-01", "10:00", "")).toBeNull();
  });
});

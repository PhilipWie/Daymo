import { describe, expect, it } from "vitest";

import {
  changeInput,
  checkDraft,
  draftOf,
  newDraft,
  rebase,
  setAllDay,
  setStart,
  viewOf,
} from "./draft";
import { allDay, timed } from "./test-events";

const zone = "Europe/Berlin";
const event = timed("Demo", "2026-12-31T22:00", "2026-12-31T23:30");
const draft = draftOf(event, zone);
const times = ({ startDate, startTime, endDate, endTime }: typeof draft) =>
  `${startDate} ${startTime} - ${endDate} ${endTime}`;

describe("a new draft", () => {
  it("is all day on a day, and an hour from a minute or from the next full hour", () => {
    expect(newDraft({ day: "2026-12-31" }, zone)).toMatchObject({
      allDay: true,
      startDate: "2026-12-31",
      endDate: "2026-12-31",
    });
    expect(times(newDraft({ day: "2026-12-31", minute: 14 * 60 + 30 }, zone))).toBe(
      "2026-12-31 14:30 - 2026-12-31 15:30",
    );
    const now = new Date("2026-12-31T22:10:00Z");
    expect(times(newDraft("now", zone, now))).toBe("2027-01-01 00:00 - 2027-01-01 01:00");
  });
});

describe("editing the times", () => {
  it("keeps the length when the start moves, also over midnight", () => {
    expect(times(setStart(draft, { startTime: "23:00" }))).toBe(
      "2026-12-31 23:00 - 2027-01-01 00:30",
    );
    const days = draftOf(allDay("Trip", "2026-12-30", "2027-01-02"), zone);
    expect(setStart(days, { startDate: "2027-01-05" }).endDate).toBe("2027-01-08");
  });

  it("keeps the length while the start is being typed", () => {
    const cleared = setStart(draft, { startDate: "" });
    expect(cleared.endDate).toBe("2026-12-31");
    expect(setStart(cleared, { startDate: "2027-01-02" }).endDate).toBe("2027-01-02");
  });

  it("leaves out a day that the event only touches at midnight", () => {
    const late = draftOf(timed("Late", "2026-12-30T22:00", "2027-01-01T00:00"), zone);
    const days = setAllDay(late, true);
    expect(days.endDate).toBe("2026-12-31");
    expect(setAllDay(days, false)).toEqual(late);
    // Other days: through the last of them.
    expect(times(setAllDay({ ...days, endDate: "2027-01-02" }, false))).toBe(
      "2026-12-30 22:00 - 2027-01-03 00:00",
    );
    const one = draftOf(timed("Evening", "2026-12-31T22:00", "2027-01-01T00:00"), zone);
    expect(setAllDay(one, true).endDate).toBe("2026-12-31");
    expect(setAllDay(setAllDay(one, true), false)).toEqual(one);
  });

  it("keeps the length over switching to all day while the start is empty", () => {
    const cleared = setStart(draft, { startDate: "" });
    const days = setAllDay(cleared, true);
    expect(setStart(days, { startDate: "2027-01-05" }).endDate).toBe("2027-01-05");
    const back = setAllDay(days, false);
    expect(times(setStart(back, { startDate: "2027-01-05" }))).toBe(
      "2027-01-05 22:00 - 2027-01-05 23:30",
    );
    // Also without the day that it only touches at midnight.
    const late = draftOf(timed("Late", "2026-12-30T22:00", "2027-01-01T00:00"), zone);
    const whole = setAllDay(setStart(late, { startDate: "" }), true);
    expect(setStart(whole, { startDate: "2027-01-05" }).endDate).toBe("2027-01-06");
  });

  it("keeps the days for all day and brings the times back", () => {
    const days = setAllDay(draft, true);
    expect(days).toMatchObject({ startDate: "2026-12-31", endDate: "2026-12-31" });
    expect(setAllDay(days, false)).toEqual(draft);
    const fromDays = draftOf(allDay("Trip", "2026-12-30"), zone);
    expect(times(setAllDay(fromDays, false))).toBe("2026-12-30 09:00 - 2026-12-30 10:00");
  });

  it("takes a start whose time and date were cleared before and after switching", () => {
    const timeless = setAllDay(setStart(draft, { startTime: "" }), true);
    const empty = setAllDay(setStart(timeless, { startDate: "" }), false);
    const dated = setStart(empty, { startDate: "2026-12-31" });
    expect(times(setStart(dated, { startTime: "23:00" }))).toBe(
      "2026-12-31 23:00 - 2027-01-01 00:30",
    );
    // Without any earlier time there is no length to keep.
    const none = { ...empty, movedFrom: { date: "2026-12-31", time: "" } };
    const typed = setStart(setStart(none, { startDate: "2026-12-31" }), { startTime: "21:00" });
    expect(times(typed)).toBe("2026-12-31 21:00 - 2026-12-31 23:30");
  });
});

describe("the checks", () => {
  it("name the field", () => {
    expect(checkDraft({ ...draft, title: " " }, event, zone)).toEqual({ title: "titleMissing" });
    expect(checkDraft({ ...draft, endTime: "21:00" }, event, zone)).toEqual({
      endTime: "endBeforeStart",
    });
    expect(checkDraft({ ...draft, endDate: "2026-12-30" }, event, zone)).toEqual({
      endDate: "endBeforeStart",
    });
    expect(checkDraft({ ...draft, startDate: "2026-02-30", endTime: "" }, event, zone)).toEqual({
      startDate: "invalidDate",
      endTime: "invalidTime",
    });
  });
});

describe("the change to send", () => {
  it("has only the fields that differ", () => {
    expect(changeInput(draft, { ...draft, title: " New " })).toEqual({ title: "New" });
    expect(changeInput(draft, { ...draft, endTime: "23:45" })).toEqual({
      start: "2026-12-31T22:00",
      end: "2026-12-31T23:45",
      timeZone: zone,
    });
    expect(changeInput(draft, setAllDay(draft, true))).toEqual({
      startDate: "2026-12-31",
      endDate: "2026-12-31",
    });
  });

  it("has both ends if one differs, also for whole days", () => {
    const trip = draftOf(allDay("Trip", "2026-12-30", "2027-01-02"), zone);
    const both = { startDate: "2026-12-30", endDate: "2027-01-03" };
    expect(changeInput(trip, { ...trip, endDate: "2027-01-03" })).toEqual(both);
    expect(changeInput(trip, { ...trip, notes: "n" })).toEqual({ notes: "n" });
  });

  it("keeps a time in the hour that spring skips as long as it says", () => {
    const night = timed("Night", "2027-03-28T01:00", "2027-03-28T03:00");
    const mine = draftOf(night, zone);
    const changed = { ...mine, startTime: "02:30" };
    expect(checkDraft(changed, night, zone)).toEqual({});
    // 02:30 is read as 03:30, after the end by the clock: half an hour from there.
    expect(viewOf(changeInput(mine, changed), night, night.id, zone)).toMatchObject({
      startsAt: "2027-03-28T01:30:00.000Z",
      endsAt: "2027-03-28T02:00:00.000Z",
    });
  });

  it("has what an attempt without an answer may have saved", () => {
    expect(changeInput(draft, draft, [{ ...draft, title: "Lost" }])).toEqual({ title: "Demo" });
  });

  it("edits an event of another zone in that zone", () => {
    const away = timed("Call", "2026-12-31T09:00", "2026-12-31T10:00", "America/New_York");
    const mine = draftOf(away, zone);
    expect(mine).toMatchObject({ timeZone: "America/New_York", startTime: "09:00" });
    expect(changeInput(mine, { ...mine, notes: "n" })).toEqual({ notes: "n" });
    const later = changeInput(mine, setStart(mine, { startTime: "11:00" }));
    expect(later).toEqual({
      start: "2026-12-31T11:00",
      end: "2026-12-31T12:00",
      timeZone: "America/New_York",
    });
    expect(viewOf(later, away, away.id, zone)).toMatchObject({
      startsAt: "2026-12-31T16:00:00.000Z",
      timezone: "America/New_York",
    });
  });

  it("keeps the instants of the second pass of a doubled hour", () => {
    // 02:15 and 02:45 after the clocks went back.
    const second = timed("Night", "2026-10-25T01:15:00Z", "2026-10-25T01:45:00Z");
    const mine = draftOf(second, zone);
    const renamed = changeInput(mine, { ...mine, title: "Renamed" });
    expect(viewOf(renamed, second, second.id, zone)).toMatchObject({
      startsAt: second.startsAt,
      endsAt: second.endsAt,
    });
    const longer = changeInput(mine, { ...mine, endTime: "02:50" });
    expect(checkDraft({ ...mine, endTime: "02:50" }, second, zone)).toEqual({});
    expect(viewOf(longer, second, second.id, zone)).toMatchObject({
      startsAt: second.startsAt,
      // Again by the clock: 35 minutes from the second 02:15.
      endsAt: "2026-10-25T01:50:00.000Z",
    });
  });
});

describe("after a change elsewhere", () => {
  it("keeps what the user changed, the times as one", () => {
    const current = { ...draft, title: "Theirs", startTime: "20:00" };
    expect(rebase(draft, { ...draft, notes: "Mine" }, current)).toEqual({
      ...current,
      notes: "Mine",
    });
    expect(rebase(draft, { ...draft, endTime: "23:45" }, current)).toEqual({
      ...draft,
      title: "Theirs",
      endTime: "23:45",
    });
  });
});

describe("an event in a zone that this browser does not know", () => {
  const lost = { ...event, timezone: "Mars/Olympus_Mons" } as typeof event;

  it("shows new times in the zone of the user, without failing", () => {
    const input = { start: "2026-12-31T21:00", end: "2026-12-31T22:00" };
    expect(viewOf(input, lost, lost.id, zone)).toMatchObject({
      timezone: zone,
      startsAt: "2026-12-31T20:00:00.000Z",
    });
  });
});

describe("a new entry with a length", () => {
  it("ends that much later on the clock, also past midnight", () => {
    const draft = newDraft({ day: "2027-03-28", minute: 60, minutes: 180 }, "Europe/Berlin");
    expect([draft.startTime, draft.endDate, draft.endTime]).toEqual([
      "01:00",
      "2027-03-28",
      "04:00",
    ]);
    const late = newDraft({ day: "2026-12-31", minute: 1380, minutes: 60 }, "Europe/Berlin");
    expect([late.endDate, late.endTime]).toEqual(["2027-01-01", "00:00"]);
  });
});

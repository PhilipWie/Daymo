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

  it("keeps the days for all day and brings the times back", () => {
    const days = setAllDay(draft, true);
    expect(days).toMatchObject({ startDate: "2026-12-31", endDate: "2026-12-31" });
    expect(setAllDay(days, false)).toEqual(draft);
    const fromDays = draftOf(allDay("Trip", "2026-12-30"), zone);
    expect(times(setAllDay(fromDays, false))).toBe("2026-12-30 09:00 - 2026-12-30 10:00");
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
      end: "2026-12-31T23:45",
      timeZone: zone,
    });
    expect(changeInput(draft, setAllDay(draft, true))).toEqual({
      startDate: "2026-12-31",
      endDate: "2026-12-31",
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

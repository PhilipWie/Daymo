import { describe, expect, it } from "vitest";

import {
  busiestHours,
  periodRange,
  shownHours,
  sumFocus,
  type FocusPeriod,
  type FocusSums,
  type StatSession,
} from "./focus-stats";

const iso = (time: number) => new Date(time).toISOString();

function session(start: string, minutes: number, more: Partial<StatSession> = {}): StatSession {
  const startedAt = Date.parse(start);
  return {
    kind: "focus",
    status: "completed",
    plannedSeconds: minutes * 60,
    startedAt: iso(startedAt),
    endedAt: iso(startedAt + minutes * 60_000),
    pausedAt: null,
    pausedMs: 0,
    projectId: null,
    projectName: null,
    projectColor: null,
    ...more,
  };
}

/** A Thursday, 14:00 in Berlin. */
const now = new Date("2027-05-06T12:00:00Z");
const sum = (
  sessions: StatSession[],
  period: FocusPeriod = "this_week",
  zone = "Europe/Berlin",
  at = now,
) => sumFocus(sessions, period, at, zone);

/** The cells of the grid that have time, as weekday, hour and seconds. */
const cells = ({ hours }: FocusSums) =>
  hours.flatMap((day, weekday) =>
    day.flatMap((seconds, hour) => (seconds ? [[weekday + 1, hour, seconds]] : [])),
  );
const add = (values: number[]) => values.reduce((all, each) => all + each, 0);
function adds(sums: FocusSums) {
  expect(add(sums.days.map(({ seconds }) => seconds))).toBe(sums.total);
  expect(add(sums.projects.map(({ seconds }) => seconds))).toBe(sums.total);
  expect(add(sums.hours.flat())).toBe(sums.total);
}

describe("periodRange", () => {
  const of = (period: FocusPeriod, at = now) => {
    const { from, to, comparedTo, running, previousEnd } = periodRange(period, at, "Europe/Berlin");
    return { from, to, comparedTo, running, cut: iso(previousEnd) };
  };

  it("starts the weeks on Monday and cuts the one before at the same time", () => {
    expect(of("this_week")).toEqual({
      from: "2027-05-03",
      to: "2027-05-09",
      comparedTo: "2027-04-29",
      running: true,
      cut: "2027-04-29T12:00:00.000Z",
    });
    expect(of("last_week")).toEqual({
      from: "2027-04-26",
      to: "2027-05-02",
      comparedTo: "2027-04-25",
      running: false,
      cut: "2027-04-25T22:00:00.000Z",
    });
  });

  it("takes whole months, and the same day of the one before", () => {
    expect(of("this_month")).toMatchObject({
      from: "2027-05-01",
      to: "2027-05-31",
      comparedTo: "2027-04-06",
      cut: "2027-04-06T12:00:00.000Z",
    });
    expect(of("last_month")).toMatchObject({
      from: "2027-04-01",
      to: "2027-04-30",
      comparedTo: "2027-03-31",
    });
  });

  it("caps the day at the end of a shorter month", () => {
    expect(of("this_month", new Date("2027-03-30T08:00:00Z"))).toMatchObject({
      comparedTo: "2027-02-28",
      cut: "2027-02-28T23:00:00.000Z",
    });
  });
});

describe("clock changes", () => {
  it("cuts the week before at the same wall time, in a week with a change", () => {
    // Thursday 1 April 2027, 14:00 in Berlin, summer time since Sunday.
    const { previousStart, previousEnd, start } = periodRange(
      "this_week",
      new Date("2027-04-01T12:00:00Z"),
      "Europe/Berlin",
    );
    expect([iso(previousStart), iso(previousEnd), iso(start)]).toEqual([
      "2027-03-21T23:00:00.000Z",
      "2027-03-25T13:00:00.000Z",
      "2027-03-28T22:00:00.000Z",
    ]);
    // Sunday itself, 12:00, after the change: a week before is still winter time.
    const sunday = periodRange("this_week", new Date("2027-03-28T10:00:00Z"), "Europe/Berlin");
    expect(iso(sunday.previousEnd)).toBe("2027-03-21T11:00:00.000Z");
  });

  it("follows a zone whose clocks change at midnight", () => {
    // In Cairo, Friday 30 April 2027 begins at 01:00. The session runs from
    // 23:30 on Thursday to 01:30 on Friday, which is one hour.
    const at = new Date("2027-04-30T10:00:00Z");
    const sums = sum([session("2027-04-29T21:30:00Z", 60)], "this_week", "Africa/Cairo", at);
    expect(sums.days.slice(3, 5).map(({ seconds }) => seconds)).toEqual([1800, 1800]);
    expect(cells(sums)).toEqual([
      [4, 23, 1800],
      [5, 1, 1800],
    ]);
    adds(sums);
  });
});

describe("sumFocus", () => {
  it("sums by day, project, weekday and hour in the zone", () => {
    const project = { projectId: "p", projectName: "Demo", projectColor: "#3566b0" };
    const sums = sum([
      session("2027-05-03T07:00:00Z", 25, project),
      session("2027-05-04T07:45:00Z", 30),
    ]);
    expect(sums.total).toBe(55 * 60);
    expect(sums.days.slice(0, 3).map(({ seconds }) => seconds)).toEqual([1500, 1800, 0]);
    expect(sums.days).toHaveLength(7);
    expect(sums.projects).toEqual([
      { id: null, name: null, color: null, seconds: 1800 },
      { id: "p", name: "Demo", color: "#3566b0", seconds: 1500 },
    ]);
    expect(cells(sums)).toEqual([
      [1, 9, 1500],
      [2, 9, 900],
      [2, 10, 900],
    ]);
    expect(sums).toMatchObject({ sessions: 2, average: 1650, endedEarly: 0 });
    adds(sums);
  });

  it("splits a session over midnight, and clips it to the period", () => {
    // From 23:50 on Sunday to 00:20 on Monday.
    const over = session("2027-05-02T21:50:00Z", 30);
    const here = sum([over]);
    expect(here.total).toBe(1200);
    expect(cells(here)).toEqual([[1, 0, 1200]]);
    const before = sum([over], "last_week");
    expect(before.total).toBe(600);
    expect(cells(before)).toEqual([[7, 23, 600]]);
    expect([here.sessions, before.sessions]).toEqual([1, 1]);
  });

  it("spreads the time without the pauses, and loses no second", () => {
    // 100 seconds of focus in three hours, two of them in every hour a third.
    const paused = session("2027-05-03T07:20:00Z", 180, {
      plannedSeconds: 100,
      pausedMs: 10_700_000,
    });
    const sums = sum([paused]);
    expect(sums.total).toBe(100);
    expect(cells(sums).map(([, hour]) => hour)).toEqual([9, 10, 11, 12]);
    adds(sums);
  });

  it("leaves out the hour that the clocks skip", () => {
    // 01:30 to 03:30 in Berlin is one hour.
    const sums = sum(
      [session("2027-03-28T00:30:00Z", 60)],
      "this_week",
      "Europe/Berlin",
      new Date("2027-03-28T20:00:00Z"),
    );
    expect(cells(sums)).toEqual([
      [7, 1, 1800],
      [7, 3, 1800],
    ]);
    adds(sums);
  });

  it("counts the hour that the clocks repeat twice", () => {
    // 01:30 in summer time to 03:30 is three hours.
    const sums = sum(
      [session("2027-10-30T23:30:00Z", 180)],
      "this_week",
      "Europe/Berlin",
      new Date("2027-10-31T20:00:00Z"),
    );
    expect(cells(sums)).toEqual([
      [7, 1, 1800],
      [7, 2, 7200],
      [7, 3, 1800],
    ]);
    adds(sums);
  });

  it("follows a zone with a half hour", () => {
    // 09:45 to 10:15 in Kolkata.
    const sums = sum([session("2027-05-03T04:15:00Z", 30)], "this_week", "Asia/Kolkata");
    expect(cells(sums)).toEqual([
      [1, 9, 900],
      [1, 10, 900],
    ]);
  });

  it("counts only completed focus sessions", () => {
    const start = "2027-05-03T07:00:00Z";
    const sums = sum([
      session(start, 5, { kind: "short_break" }),
      session(start, 25, { status: "cancelled" }),
      session(start, 25, { status: "running", endedAt: null }),
    ]);
    expect(sums).toMatchObject({ total: 0, sessions: 0, average: 0, projects: [], previous: 0 });
  });

  it("tells ended early apart, with a second for the clock", () => {
    const start = "2027-05-03T07:00:00Z";
    const ended = (seconds: number) =>
      session(start, 25, { endedAt: iso(Date.parse(start) + seconds * 1000) });
    expect(sum([ended(1500), ended(1499), ended(1498), ended(0)])).toMatchObject({
      sessions: 4,
      endedEarly: 2,
    });
  });

  it("compares with the same stretch of the period before", () => {
    const sums = sum([
      // Last week: Monday, then Thursday around 14:00, then Friday.
      session("2027-04-26T07:00:00Z", 30),
      session("2027-04-29T11:50:00Z", 20),
      session("2027-04-30T07:00:00Z", 30),
    ]);
    expect(sums).toMatchObject({ total: 0, previous: 2400 });
  });
});

describe("the grid", () => {
  const hours = (...used: [hour: number, seconds: number][]) => {
    const day = new Array<number>(24).fill(0);
    for (const [hour, seconds] of used) day[hour] = seconds;
    return [day];
  };

  it("shows at least 8 to 20, and every used hour", () => {
    expect(shownHours(hours())).toEqual([...Array(13).keys()].map((index) => index + 8));
    expect(shownHours(hours([6, 1], [23, 1]))).toEqual(
      [...Array(18).keys()].map((index) => index + 6),
    );
  });

  it("names the two neighbouring hours with the most", () => {
    expect(busiestHours(hours([9, 50], [10, 40], [15, 80]))).toEqual({ from: 9, to: 11 });
    expect(busiestHours(hours([13, 5]))).toEqual({ from: 13, to: 15 });
    expect(busiestHours(hours([23, 5]))).toEqual({ from: 22, to: 24 });
    expect(busiestHours(hours())).toBeNull();
  });
});

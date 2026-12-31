import { describe, expect, it } from "vitest";

import {
  asOf,
  elapsedSeconds,
  plannedEnd,
  remainingSeconds,
  roundsFrom,
  roundsOf,
  type FocusClock,
  type FocusKind,
  type FocusStatus,
} from "./focus";

const session = (more: Partial<FocusClock> = {}): FocusClock & { version: number } => ({
  status: "running",
  plannedSeconds: 1500,
  startedAt: "2027-03-01T09:00:00Z",
  pausedAt: null,
  pausedMs: 0,
  endedAt: null,
  version: 1,
  ...more,
});
const at = (time: string) => new Date(`2027-03-01T${time}Z`);

describe("elapsedSeconds", () => {
  it("counts from the start without the pauses", () => {
    expect(elapsedSeconds(session(), at("09:10:00.900"))).toBe(600);
    expect(elapsedSeconds(session({ pausedMs: 120_000 }), at("09:10:00"))).toBe(480);
  });

  it("stands still while paused and after the end", () => {
    const paused = session({ status: "paused", pausedAt: at("09:05:00"), pausedMs: 60_000 });
    expect(elapsedSeconds(paused, at("18:00:00"))).toBe(240);
    const over = session({ status: "completed", endedAt: at("09:20:00") });
    expect(elapsedSeconds(over, at("18:00:00"))).toBe(1200);
  });

  it("is never negative and never more than planned", () => {
    expect(elapsedSeconds(session(), at("08:00:00"))).toBe(0);
    expect(elapsedSeconds(session(), at("12:00:00"))).toBe(1500);
    expect(remainingSeconds(session(), at("08:00:00"))).toBe(1500);
    expect(remainingSeconds(session(), at("12:00:00"))).toBe(0);
  });

  // In Europe/Berlin the clocks move at 01:00 UTC on both days.
  it.each(["2027-03-28", "2027-10-31"])("counts real time over the clock change on %s", (date) => {
    const running = session({ startedAt: `${date}T00:50:00Z` });
    expect(elapsedSeconds(running, `${date}T01:10:00Z`)).toBe(1200);
    expect(plannedEnd(running)?.toISOString()).toBe(`${date}T01:15:00.000Z`);
  });
});

describe("plannedEnd", () => {
  it("moves with the pauses, and only a running session has one", () => {
    expect(plannedEnd(session({ pausedMs: 60_500 }))).toEqual(at("09:26:00.500"));
    expect(plannedEnd(session({ status: "paused", pausedAt: at("09:01:00") }))).toBeNull();
    expect(plannedEnd(session({ status: "cancelled", endedAt: at("09:01:00") }))).toBeNull();
  });
});

describe("asOf", () => {
  it("completes a session whose time is up at its planned end", () => {
    expect(asOf(session(), at("09:24:59"))).toMatchObject({ status: "running", version: 1 });
    expect(asOf(session(), at("12:00:00"))).toMatchObject({
      status: "completed",
      endedAt: at("09:25:00"),
      version: 2,
    });
    const paused = session({ status: "paused", pausedAt: at("09:01:00") });
    expect(asOf(paused, at("12:00:00"))).toBe(paused);
  });
});

describe("roundsOf", () => {
  const done = (kind: FocusKind, status: FocusStatus = "completed") => ({ kind, status });
  const focus = done("focus");
  const short = done("short_break");

  it.each([
    [[], 0, "focus"],
    [[focus], 1, "short_break"],
    [[focus, short], 1, "focus"],
    [[focus, focus, focus, focus], 4, "long_break"],
    [[focus, focus, focus, focus, done("long_break")], 0, "focus"],
    [[focus, focus, focus, focus, short, focus], 5, "short_break"],
    [[focus, done("focus", "cancelled")], 1, "focus"],
    [[focus, done("short_break", "cancelled")], 1, "focus"],
    [[focus, done("long_break", "cancelled")], 1, "focus"],
    // The one that is running does not count yet.
    [[focus, done("focus", "running")], 1, "short_break"],
  ])("counts %j", (day, rounds, suggested) => {
    expect(roundsOf(day)).toEqual({ rounds, suggested });
  });
});

describe("roundsFrom", () => {
  it.each([
    ["at noon, the day", "12:00", "2027-07-01T00:00:00.000Z"],
    ["a minute after midnight, the last hour", "00:01", "2027-06-30T23:01:00.000Z"],
    ["an hour after midnight, the day", "01:00", "2027-07-01T00:00:00.000Z"],
  ])("counts %s", (_name, time, from) => {
    const midnight = new Date("2027-07-01T00:00:00Z");
    expect(roundsFrom(midnight, new Date(`2027-07-01T${time}:00Z`)).toISOString()).toBe(from);
  });
});

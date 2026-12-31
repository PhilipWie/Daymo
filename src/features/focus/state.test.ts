import { describe, expect, it } from "vitest";

import type { ListedSessionView } from "@/lib/focus";

import {
  applyAction,
  clockText,
  estimateOffset,
  newest,
  suggestionAfter,
  type FocusSnapshot,
} from "./state";

const at = (time: string) => Date.parse(`2027-05-03T${time}Z`);

const snapshot = (now: string, session: ListedSessionView | null = null): FocusSnapshot => ({
  timeZone: "UTC",
  state: {
    now: `2027-05-03T${now}Z`,
    session,
    lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
    rounds: 0,
    suggested: "focus",
  },
});

describe("the clock of the server", () => {
  it("is read in the middle between the request and the answer", () => {
    expect(estimateOffset("2027-05-03T12:00:10.000Z", at("12:00:00"), at("12:00:04"))).toBe(8_000);
    expect(estimateOffset("2027-05-03T11:59:00.000Z", at("12:00:00"), at("12:00:00"))).toBe(-60_000);
  });

  it("is shown with minutes and seconds", () => {
    expect([0, 9, 1500, 10_800].map(clockText)).toEqual(["00:00", "00:09", "25:00", "180:00"]);
  });
});

describe("the newer state", () => {
  it("is never replaced by an older one, and keeps the day", () => {
    const held = { ...snapshot("12:00:10"), day: [] };
    expect(newest(held, snapshot("12:00:00"))).toBe(held);
    expect(newest(held, snapshot("12:00:20"))).toEqual({ ...snapshot("12:00:20"), day: [] });
    expect(newest(undefined, held)).toBe(held);
  });
});

describe("an action before the answer", () => {
  const started = applyAction(
    { ...snapshot("12:00:00"), day: [] },
    { type: "start", id: "a", kind: "focus" },
    at("12:00:00"),
  );

  it("shows the session of a start, with the length of the settings", () => {
    expect(started.state.session).toMatchObject({ status: "running", plannedSeconds: 1500 });
    expect(started.day).toHaveLength(1);
  });

  it("counts the pause out, and ends and removes", () => {
    const paused = applyAction(started, { type: "pause", id: "a", version: 1 }, at("12:05:00"));
    expect(paused.state.session?.status).toBe("paused");
    const resumed = applyAction(paused, { type: "resume", id: "a", version: 2 }, at("12:07:00"));
    expect(resumed.state.session).toMatchObject({ status: "running", pausedMs: 120_000 });
    const done = applyAction(resumed, { type: "finish", id: "a", version: 3 }, at("12:10:00"));
    expect(done.state.session).toBeNull();
    expect(done.day![0]).toMatchObject({ status: "completed", pausedMs: 120_000 });
    expect(applyAction(done, { type: "remove", id: "a", version: 4 }, 0).day).toEqual([]);
  });

  it("suggests a long break after the fourth round", () => {
    expect(suggestionAfter("focus", 2)).toBe("short_break");
    expect(suggestionAfter("focus", 3)).toBe("long_break");
    expect(suggestionAfter("short_break", 3)).toBe("focus");
  });
});

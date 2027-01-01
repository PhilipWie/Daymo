// Serving days from more days that were read, and how old they are.
import { describe, expect, it } from "vitest";

import type { BlockView } from "@/features/planning/types";

import { aheadRanges } from "./address";
import {
  FRESH_FOR,
  isFresh,
  keep,
  lastRead,
  MAX_DONE,
  outdate,
  pick,
  remember,
  view,
  type Past,
  type Read,
  type Store,
} from "./state";
import { allDay, dueTask, timed } from "./test-events";
import type { CalendarSnapshot } from "./types";

const snapshot = (more: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
  ...more,
});

const block = (id: string, startsAt: string, endsAt: string) =>
  ({ id, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() }) as
    BlockView;

const day = (date: string) => ({ from: date, to: date });
const other = snapshot({ readAt: 0, from: "2026-01-05", to: "2026-01-11" });

describe("days out of more days", () => {
  const series = { ...timed("weekly", "2026-12-24T09:00", "2026-12-24T10:00") };
  const week = snapshot({
    events: [
      allDay("bar", "2026-12-29", "2026-12-31"),
      timed("night", "2026-12-30T23:00", "2026-12-31T01:00"),
      timed("ended", "2026-12-30T22:00", "2026-12-31T00:00"),
      { ...timed("weekly", "2026-12-31T09:00", "2026-12-31T10:00"), occurrenceDate: "2026-12-31" },
      timed("later", "2027-01-01T00:00", "2027-01-01T01:00"),
    ],
    series: { weekly: series, gone: series },
    tasks: [dueTask("today", "2026-12-31"), dueTask("tomorrow", "2027-01-01")],
    blocks: [
      // 23:00 to 00:30 and 22:00 to 00:00 in Berlin.
      block("over", "2026-12-30T22:00Z", "2026-12-30T23:30Z"),
      block("before", "2026-12-30T21:00Z", "2026-12-30T23:00Z"),
    ],
  });
  const store = keep({}, week);

  it("are cut as the server lists them, also with what reaches over their edges", () => {
    const shown = pick(store, other, day("2026-12-31"));
    expect(shown.missing).toBeUndefined();
    expect([shown.from, shown.to, shown.readAt]).toEqual(["2026-12-31", "2026-12-31", 1]);
    expect(shown.events.map(({ id }) => id)).toEqual(["bar", "night", "weekly"]);
    expect(Object.keys(shown.series)).toEqual(["weekly"]);
    expect(shown.tasks.map(({ id }) => id)).toEqual(["today"]);
    expect(shown.blocks!.map(({ id }) => id)).toEqual(["over"]);
  });

  it("are missing, without other days' entries, if nothing has all of them", () => {
    const shown = pick(store, other, { from: "2027-01-02", to: "2027-01-04" });
    expect(shown).toMatchObject({ missing: true, events: [], tasks: [], from: "2027-01-02" });
  });

  it("come from the newest that has them", () => {
    const newer = snapshot({ readAt: 2, from: "2026-12-31", to: "2026-12-31" });
    expect(pick(keep(store, newer), other, day("2026-12-31")).events).toEqual([]);
    const older = { ...newer, readAt: 0 };
    expect(pick(keep(store, older), other, day("2026-12-31")).events).toHaveLength(3);
  });

  it("have what is not planned and the next change as read last", () => {
    const task = { tasks: [], total: 7 };
    const newest = { ...other, readAt: 9, unplanned: task, changesAt: "2027-01-01T00:00:00Z" };
    const kept = keep(store, newest);
    for (const range of [day("2026-12-31"), day("2027-03-01")]) {
      expect(pick(kept, week, range)).toMatchObject({
        unplanned: task,
        changesAt: "2027-01-01T00:00:00Z",
      });
    }
  });

  it("say nothing of fewer days if there were too many entries", () => {
    const full = keep({}, snapshot({ tooMany: true }));
    expect(pick(full, other, day("2026-12-31")).missing).toBe(true);
    expect(pick(full, other, week).tooMany).toBe(true);
  });

  it("are not those of another time zone", () => {
    const moved = { ...other, readAt: 5, timeZone: "America/New_York" };
    expect(pick(keep(store, moved), other, day("2026-12-31")).missing).toBe(true);
  });

  it("show a change on its way also while they are missing", () => {
    const event = timed("new", "2027-03-01T09:00", "2027-03-01T10:00");
    const shown = view(store, other, [{ type: "create", event }], day("2027-03-01"));
    expect(shown.events).toMatchObject([{ id: "new", pending: true }]);
  });
});

describe("the limit of kept days", () => {
  it("drops those that were read first", () => {
    let store: Store = {};
    for (let index = 1; index <= 40; index++) {
      const date = `2027-03-${String(index).padStart(2, "0")}`;
      store = keep(store, snapshot({ readAt: index, ...day(date) }));
    }
    const kept = Object.values(store).map(({ readAt }) => readAt);
    expect(kept).toHaveLength(24);
    expect(Math.min(...kept)).toBe(17);
  });
});

describe("how old days are", () => {
  const reads: Read[] = [
    { from: "2026-12-28", to: "2027-01-03", at: 1_000 },
    { from: "2026-12-31", to: "2026-12-31", at: 5_000 },
    { from: "2027-01-04", to: "2027-01-10", at: 9_000, tooMany: true },
  ];

  it("is that of the last read that had all of them", () => {
    expect(lastRead(reads, day("2026-12-31"))).toBe(5_000);
    expect(lastRead(reads, day("2026-12-30"))).toBe(1_000);
    expect(lastRead(reads, day("2027-01-05"))).toBeUndefined();
  });

  it("is fresh for a minute", () => {
    expect(isFresh(reads, day("2026-12-30"), 1_000 + FRESH_FOR - 1)).toBe(true);
    expect(isFresh(reads, day("2026-12-30"), 1_000 + FRESH_FOR)).toBe(false);
  });
});

describe("the days to read in advance", () => {
  const dates = (view: Parameters<typeof aheadRanges>[0]["view"], date = "2026-12-31") =>
    aheadRanges({ view, date }).map(({ from, to }) => `${from} ${to}`);

  it("are the week before and after, and the month before and after", () => {
    expect(dates("week")).toEqual([
      "2026-12-28 2027-01-03",
      "2026-12-21 2026-12-27",
      "2027-01-04 2027-01-10",
    ]);
    expect(dates("month")).toEqual([
      "2026-11-30 2027-01-03",
      "2026-10-26 2026-12-06",
      "2026-12-28 2027-01-31",
    ]);
  });

  it("are whole weeks for days, so that steps within them need no request", () => {
    expect(dates("day")).toEqual([
      "2026-12-28 2027-01-03",
      "2026-12-21 2026-12-27",
      "2027-01-04 2027-01-10",
    ]);
    // Three days from a Saturday reach into the next week.
    expect(dates("3days", "2027-01-02")[0]).toBe("2026-12-28 2027-01-10");
  });
});

describe("changes that are done", () => {
  const event = timed("moved", "2027-01-05T09:00", "2027-01-05T10:00");
  const next = snapshot({ from: "2027-01-04", to: "2027-01-10", readAt: 5 });
  const done = (readAt: number, key = "event moved") =>
    ({ key, readAt, kind: "event", change: { type: "update", event } }) as const;
  const ids = (past: Past, shown = next) =>
    view({}, shown, [], shown, past).events.map(({ id, pending }) => [id, pending]);

  it("show on days that were read before them, and not on those read after", () => {
    expect(ids({ done: [done(6)] })).toEqual([["moved", undefined]]);
    expect(ids({ done: [done(5)] })).toEqual([]);
  });

  it("are one for each key, and no more than the limit", () => {
    let past: Past = { done: [] };
    past = remember(past, done(1), "");
    past = remember(past, done(2), "");
    expect(past.done).toHaveLength(1);
    for (let index = 0; index < MAX_DONE; index++) {
      past = remember(past, done(10 + index, `event ${index}`), "shown");
    }
    expect(past.done).toHaveLength(MAX_DONE);
    // What was read before the dropped one could not be put right anymore.
    expect(past.floor).toEqual({ readAt: 2, held: "shown" });
  });

  it("keep what was done on the days on screen, unless it may be taken back", () => {
    const held = `${next.from} ${next.to}`;
    expect(outdate({ done: [done(6)] }, 7, held, true).done).toHaveLength(1);
    expect(outdate({ done: [done(6)] }, 7, held).done).toEqual([]);
  });

  it("can leave older days unshown, but for those on screen", () => {
    const store = keep({}, next);
    const week = { from: next.from, to: next.to };
    const past = outdate({ done: [done(6)] }, 7, "");
    expect(past.done).toEqual([]);
    expect(pick(store, other, week, past.floor).missing).toBe(true);
    const held = outdate({ done: [] }, 7, `${next.from} ${next.to}`);
    expect(pick(store, other, week, held.floor).missing).toBeUndefined();
  });
});

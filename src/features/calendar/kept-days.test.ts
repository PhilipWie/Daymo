// Serving days from more days that were read, and how old they are.
import { describe, expect, it } from "vitest";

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
import { task } from "./test-events";
import type { CalendarSnapshot } from "./types";

const snapshot = (more: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks: [],
  ...more,
});

const day = (date: string) => ({ from: date, to: date });
const other = snapshot({ readAt: 0, from: "2026-01-05", to: "2026-01-11" });

describe("days out of more days", () => {
  const week = snapshot({
    tasks: [
      task("bar", "2026-12-29", { lastDate: "2026-12-31" }),
      task("before", "2026-12-30"),
      task("today", "2026-12-31"),
      task("later", "2027-01-01"),
    ],
  });
  const store = keep({}, week);

  it("are cut as the server lists them, also with what reaches over their edges", () => {
    const shown = pick(store, other, day("2026-12-31"));
    expect(shown.missing).toBeUndefined();
    expect([shown.from, shown.to, shown.readAt]).toEqual(["2026-12-31", "2026-12-31", 1]);
    expect(shown.tasks.map(({ id }) => id)).toEqual(["bar", "today"]);
  });

  it("are missing, without other days' entries, if nothing has all of them", () => {
    const shown = pick(store, other, { from: "2027-01-02", to: "2027-01-04" });
    expect(shown).toMatchObject({ missing: true, tasks: [], from: "2027-01-02" });
  });

  it("come from the newest that has them", () => {
    const newer = snapshot({ readAt: 2, from: "2026-12-31", to: "2026-12-31" });
    expect(pick(keep(store, newer), other, day("2026-12-31")).tasks).toEqual([]);
    const older = { ...newer, readAt: 0 };
    expect(pick(keep(store, older), other, day("2026-12-31")).tasks).toHaveLength(2);
  });

  it("have what is not planned as read last", () => {
    const unplanned = { tasks: [], total: 7 };
    const kept = keep(store, { ...other, readAt: 9, unplanned });
    for (const range of [day("2026-12-31"), day("2027-03-01")]) {
      expect(pick(kept, week, range)).toMatchObject({ unplanned });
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

  it("show a change on its way only once they are there", () => {
    const change = { type: "trash", id: "today" } as const;
    expect(view(store, other, [change], day("2027-03-01")).tasks).toEqual([]);
    const shown = view(store, other, [change], day("2026-12-31"));
    expect(shown.tasks.map(({ id }) => id)).toEqual(["bar"]);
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
  const next = snapshot({
    from: "2027-01-04",
    to: "2027-01-10",
    readAt: 5,
    tasks: [task("moved", "2027-01-05")],
  });
  const done = (readAt: number, key = "complete moved") =>
    ({ key, readAt, change: { type: "complete", id: "moved" } }) as const;
  const states = (past: Past) =>
    view({}, next, [], next, past).tasks.map(({ state, pending }) => [state, pending]);

  it("show on days that were read before them, and not on those read after", () => {
    expect(states({ done: [done(6)] })).toEqual([["done", undefined]]);
    expect(states({ done: [done(5)] })).toEqual([["open", undefined]]);
  });

  it("are one for each key, and no more than the limit", () => {
    let past: Past = { done: [] };
    past = remember(past, done(1), "");
    past = remember(past, done(2), "");
    expect(past.done).toHaveLength(1);
    for (let index = 0; index < MAX_DONE; index++) {
      past = remember(past, done(10 + index, `change ${index}`), "shown");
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

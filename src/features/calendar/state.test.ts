import { describe, expect, it } from "vitest";

import { keep, KEPT_RANGES, view, type Change, type Store } from "./state";
import { allDay, timed } from "./test-events";
import type { CalendarSnapshot, EventView } from "./types";

const snapshot = (events: EventView[] = [], more: Partial<CalendarSnapshot> = {}) => ({
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events,
  tasks: [],
  ...more,
});

const shown = (events: EventView[], ...changes: Change[]) =>
  view({}, snapshot(events), changes).events.map(({ id }) => id);

const early = timed("early", "2026-12-31T09:00", "2026-12-31T10:00");
const late = timed("late", "2026-12-31T18:00", "2026-12-31T19:00");
const day = allDay("day", "2026-12-31");

describe("pending changes on top of a snapshot", () => {
  it("marks a new and a changed event as pending", () => {
    const pending = (change: Change) =>
      view({}, snapshot([early]), [change]).events.map((event) => event.pending);
    expect(pending({ type: "create", event: late })).toEqual([undefined, true]);
    expect(pending({ type: "update", event: early })).toEqual([true]);
  });

  it("puts a new event where the server would list it", () => {
    const added = timed("new", "2026-12-31T12:00", "2026-12-31T13:00");
    expect(shown([day, early, late], { type: "create", event: added })).toEqual([
      "day",
      "early",
      "new",
      "late",
    ]);
  });

  it("moves an updated event, also between all day and timed", () => {
    const dated = allDay("late", "2026-12-30");
    expect(shown([day, early, late], { type: "update", event: dated })).toEqual([
      "late",
      "day",
      "early",
    ]);
    const nowTimed = timed("day", "2026-12-31T20:00", "2026-12-31T21:00");
    expect(shown([day, early], { type: "update", event: nowTimed })).toEqual(["early", "day"]);
  });

  it("takes out what leaves the range and takes in what moves into it", () => {
    const away = timed("early", "2027-01-04T00:00", "2027-01-04T01:00");
    expect(shown([early, late], { type: "update", event: away })).toEqual(["late"]);
    const ended = timed("late", "2026-12-27T23:00", "2026-12-28T00:00");
    expect(shown([late], { type: "update", event: ended })).toEqual([]);
    const moment = timed("moment", "2026-12-28T00:00", "2026-12-28T00:00");
    expect(shown([], { type: "update", event: moment })).toEqual(["moment"]);
    expect(shown([], { type: "update", event: allDay("in", "2027-01-03", "2027-01-09") })).toEqual(
      ["in"],
    );
  });

  it("removes a trashed event", () => {
    expect(shown([early, late], { type: "trash", id: "early" })).toEqual(["late"]);
  });
});

describe("a zone that the browser does not know", () => {
  it("is replaced, so that a pending change of an event can be shown", () => {
    const unknown = { ...snapshot([early]), timeZone: "Mars/Olympus" };
    const shown = view({}, unknown, [{ type: "update", event: early }]);
    expect(shown.timeZone).toBe("Europe/Berlin");
    expect(shown.events).toHaveLength(1);
  });
});

describe("the stored ranges", () => {
  it("shows the newer of the rendered and the stored state", () => {
    const store = keep({}, snapshot([late], { readAt: 5 }));
    expect(view(store, snapshot([early]), []).events).toEqual([late]);
    expect(view(store, snapshot([early], { readAt: 6 }), []).events).toEqual([early]);
    expect(keep(store, snapshot([early], { readAt: 4 }))).toBe(store);
  });

  it("keeps only the newest few", () => {
    let store: Store = {};
    for (let index = 1; index <= KEPT_RANGES + 2; index++) {
      store = keep(store, snapshot([], { readAt: index, from: `2026-0${index}-01` }));
    }
    expect(Object.values(store).map(({ readAt }) => readAt)).toEqual(
      Array.from({ length: KEPT_RANGES }, (_, index) => KEPT_RANGES + 2 - index),
    );
  });
});

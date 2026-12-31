// Occurrences of a series share its ID, so everything goes by ID and date.
import { describe, expect, it } from "vitest";

import { layoutDay } from "./layout";
import { dayItems, layoutBars } from "./rows";
import { view, type Change } from "./state";
import { allDay, occurrence, timed } from "./test-events";
import { eventKey, type CalendarSnapshot, type EventView } from "./types";

const on = (day: string, from = "09:00", to = "10:00") =>
  occurrence(timed("Kurs", `${day}T${from}`, `${day}T${to}`)).event;
const monday = on("2026-12-28");
const thursday = on("2026-12-31");
// Moved onto the Thursday, so two occurrences of one series are on one day.
const moved = { ...on("2026-12-31", "09:30", "10:30"), occurrenceDate: "2027-01-01" };
const other = timed("Demo", "2026-12-31T12:00", "2026-12-31T13:00");

const snapshot: CalendarSnapshot = {
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [monday, thursday, moved, other],
  tasks: [],
};
const shown = (change: Change) =>
  view({}, snapshot, [change]).events.map((event) => [eventKey(event), !!event.pending]);

describe("several occurrences of one series", () => {
  it("have their own place on a day and in a week", () => {
    const pieces = layoutDay(snapshot.events, "2026-12-31", "Europe/Berlin");
    expect(pieces.map((piece) => [eventKey(piece.event), piece.column, piece.columns])).toEqual([
      ["Kurs@2026-12-31", 0, 2],
      ["Kurs@2027-01-01", 1, 2],
      ["Demo", 0, 1],
    ]);
    const days = dayItems(snapshot.events, [], ["2026-12-28", "2026-12-31"], "Europe/Berlin");
    expect(days.map((day) => day.items.length)).toEqual([1, 3]);
  });

  it("have their own row as bars", () => {
    const bar = (date: string) => ({ ...allDay("Frei", date), occurrenceDate: date });
    const bars = layoutBars(
      [bar("2026-12-28"), bar("2026-12-29")],
      ["2026-12-28", "2026-12-29"],
      "Europe/Berlin",
    );
    expect(bars.map(({ event, column }) => [eventKey(event), column])).toEqual([
      ["Frei@2026-12-28", 0],
      ["Frei@2026-12-29", 1],
    ]);
  });

  it("shows a change of one at once and locks the others", () => {
    const event = { ...thursday, ...timed("Kurs", "2026-12-31T15:00", "2026-12-31T16:00") };
    const change = { ...event, occurrenceDate: "2026-12-31" };
    expect(shown({ type: "occurrence", event: change })).toEqual([
      ["Kurs@2026-12-28", true],
      ["Kurs@2027-01-01", true],
      ["Demo", false],
      ["Kurs@2026-12-31", true],
    ]);
  });

  it("takes out only the cancelled one, and all of a trashed series", () => {
    expect(shown({ type: "cancel", id: "Kurs", date: "2026-12-31" })).toEqual([
      ["Kurs@2026-12-28", true],
      ["Kurs@2027-01-01", true],
      ["Demo", false],
    ]);
    expect(shown({ type: "trash", id: "Kurs" })).toEqual([["Demo", false]]);
  });

  it("shows a pending series as it is", () => {
    const events: [string, boolean][] = snapshot.events.map((event: EventView) => [
      eventKey(event),
      event.id === "Kurs",
    ]);
    expect(shown({ type: "pending", id: "Kurs" })).toEqual(events);
  });
});

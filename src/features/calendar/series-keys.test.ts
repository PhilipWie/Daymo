// The dates of a series share its ID, so everything goes by ID and date.
import { describe, expect, it } from "vitest";

import { layoutDay } from "./layout";
import { dayItems, layoutBars } from "./rows";
import { view } from "./state";
import { allDay, timed } from "./test-events";
import { entryKey, type CalendarSnapshot, type EntryView, type TimedEntry } from "./types";

/** The date `date` of a weekly series, drawn from `from` to `to` on `day`. */
function on(day: string, from = "09:00", to = "10:00", date = day): TimedEntry {
  const entry = timed("Kurs", `${day}T${from}`, `${day}T${to}`);
  const task = { ...entry.task, repeats: true, occurrenceDate: date, date: day };
  return { ...entry, occurrenceDate: date, task };
}

const monday = on("2026-12-28");
const thursday = on("2026-12-31");
// Moved onto the Thursday, so two dates of one series are on one day.
const moved = on("2026-12-31", "09:30", "10:30", "2027-01-01");
const other = timed("Demo", "2026-12-31T12:00", "2026-12-31T13:00");
const events: EntryView[] = [monday, thursday, moved, other];

const snapshot: CalendarSnapshot = {
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks: events.map((event) => event.task),
};

describe("several dates of one series", () => {
  it("have their own place on a day and in a week", () => {
    const pieces = layoutDay(events, "2026-12-31", "Europe/Berlin");
    expect(pieces.map((piece) => [entryKey(piece.event), piece.column, piece.columns])).toEqual([
      ["Kurs@2026-12-31", 0, 2],
      ["Kurs@2027-01-01", 1, 2],
      ["Demo", 0, 1],
    ]);
    const days = dayItems(events, ["2026-12-28", "2026-12-31"], "Europe/Berlin");
    expect(days.map((day) => day.items.length)).toEqual([1, 3]);
  });

  it("have their own row as bars", () => {
    const bar = (date: string) => ({ ...allDay("Frei", date), occurrenceDate: date });
    const bars = layoutBars(
      [bar("2026-12-28"), bar("2026-12-29")],
      ["2026-12-28", "2026-12-29"],
      "Europe/Berlin",
    );
    expect(bars.map(({ event, column }) => [entryKey(event), column])).toEqual([
      ["Frei@2026-12-28", 0],
      ["Frei@2026-12-29", 1],
    ]);
  });

  it("shows a change of one at once, and of that one only", () => {
    const change = { type: "complete", id: "Kurs", occurrenceDate: "2026-12-31" } as const;
    const shown = view({}, snapshot, [change]).tasks;
    expect(shown.map((task) => [task.occurrenceDate, task.state, !!task.pending])).toEqual([
      ["2026-12-28", "open", false],
      ["2026-12-31", "done", false],
      ["2027-01-01", "open", false],
      [null, "open", false],
    ]);
  });

  it("takes out only the trashed date, and all of a trashed series", () => {
    const left = (occurrenceDate?: string) =>
      view({}, snapshot, [{ type: "trash", id: "Kurs", occurrenceDate }]).tasks.map(
        (task) => task.occurrenceDate,
      );
    expect(left("2026-12-31")).toEqual(["2026-12-28", "2027-01-01", null]);
    expect(left()).toEqual([null]);
  });
});

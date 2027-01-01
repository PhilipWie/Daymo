import { describe, expect, it } from "vitest";

import type { BlockView } from "@/features/planning/types";

import { withBlocks } from "./blocks";
import { layoutDay } from "./layout";
import { dayItems } from "./rows";
import { dueTask, timed } from "./test-events";
import type { CalendarSnapshot } from "./types";

const zone = "Europe/Berlin";

const block = (id: string, startsAt: string, endsAt: string): BlockView => ({
  id,
  taskId: `task-${id}`,
  title: id,
  startsAt,
  endsAt,
  version: 1,
  completed: false,
  priority: "none",
  taskVersion: 1,
  parentId: null,
  recurrenceRule: null,
  projectId: null,
  projectName: null,
  projectColor: null,
});

const free = (id: string) => ({
  id,
  title: id,
  priority: "none" as const,
  version: 1,
  dueDate: null,
  dueTime: null,
  estimateMinutes: null,
  projectId: null,
  projectName: null,
  projectColor: null,
});

// 10:00 to 11:00 in Berlin.
const ten = block("a", "2026-12-31T09:00:00.000Z", "2026-12-31T10:00:00.000Z");

const snapshot: CalendarSnapshot = {
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: zone,
  series: {},
  events: [timed("Termin", "2026-12-31T10:30", "2026-12-31T11:30")],
  tasks: [dueTask("task-a", "2026-12-31")],
  blocks: [ten],
  unplanned: { tasks: [free("x"), free("y")], total: 5 },
};

describe("withBlocks", () => {
  it("lays blocks and events side by side", () => {
    const pieces = layoutDay(withBlocks(snapshot, [], []).events, "2026-12-31", zone);
    expect(pieces.map(({ event, column, columns }) => [event.title, column, columns])).toEqual([
      ["a", 0, 2],
      ["Termin", 1, 2],
    ]);
  });

  it("shows a task that is due and planned on the same day as its block alone", () => {
    const shown = withBlocks(snapshot, [], []);
    const [day] = dayItems(shown.events, shown.tasks, ["2026-12-31"], zone);
    expect(day!.items.map((item) => item.kind)).toEqual(["timed", "timed"]);
  });

  it("shows a block over midnight on both days", () => {
    const night = block("n", "2026-12-31T22:00:00.000Z", "2027-01-01T00:00:00.000Z");
    const { events } = withBlocks({ ...snapshot, blocks: [night] }, [], []);
    for (const day of ["2026-12-31", "2027-01-01"]) {
      expect(layoutDay(events, day, zone).some((piece) => piece.event.id === "n")).toBe(true);
    }
  });

  it("applies what is on its way to the blocks and to what is not planned", () => {
    const made = { id: "n", taskId: "x", title: "x", startsAt: ten.startsAt, endsAt: ten.endsAt };
    const shown = withBlocks(
      snapshot,
      [
        { type: "create", ...made },
        { type: "remove", id: "a" },
      ],
      [],
    );
    expect(shown.events.flatMap((event) => event.block?.id ?? [])).toEqual(["n"]);
    expect(shown.unplanned).toEqual({ tasks: [free("y")], total: 4 });
  });

  it("marks a completed task and hides the blocks of a trashed one", () => {
    const done = withBlocks(snapshot, [], [{ id: "task-a", type: "complete" }]);
    expect(done.events.find((event) => event.block)!.block!.completed).toBe(true);
    const trashed = withBlocks(snapshot, [], [
      { id: "task-a", type: "trash" },
      { id: "x", type: "trash" },
    ]);
    expect(trashed.events.some((event) => event.block)).toBe(false);
    expect(trashed.unplanned!.total).toBe(4);
  });
});

it("shows the block of a subtask as done with its parent", () => {
  const sub = { ...ten, parentId: "parent" };
  const done = withBlocks({ ...snapshot, blocks: [sub] }, [], [{ id: "parent", type: "complete" }]);
  expect(done.events.at(-1)!.block!.completed).toBe(true);
});

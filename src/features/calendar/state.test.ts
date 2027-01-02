import { describe, expect, it } from "vitest";

import type { TaskView } from "@/features/tasks/types";

import { keep, KEPT_RANGES, view, type Store } from "./state";
import { task } from "./test-events";
import type { CalendarSnapshot, TaskEntry } from "./types";

const snapshot = (tasks: TaskEntry[] = [], more: Partial<CalendarSnapshot> = {}) => ({
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks,
  ...more,
});

const early = task("early", "2026-12-31", { dueTime: "09:00:00" });
const late = task("late", "2026-12-31", { dueTime: "18:00:00" });
const day = task("day", "2026-12-31");
const update = (id: string, values: Partial<TaskView>) =>
  ({ type: "update", id, values }) as const;
const ids = (tasks: TaskEntry[], change: Parameters<typeof view>[2][number]) =>
  view({}, snapshot(tasks), [change]).tasks.map((entry) => entry.id);

describe("pending changes on top of a snapshot", () => {
  const made = (values: Partial<TaskView>) =>
    ({
      type: "create",
      task: {
        id: "new",
        title: "new",
        notes: "",
        priority: "none",
        projectId: null,
        dueDate: "2026-12-31",
        dueTime: "12:00",
        recurrenceRule: null,
        version: 1,
        ...values,
      } as TaskView,
    }) as const;

  it("marks a new and a changed task as pending", () => {
    const pending = (change: Parameters<typeof view>[2][number]) =>
      view({}, snapshot([early]), [change]).tasks.map((entry) => entry.pending);
    expect(pending(made({}))).toEqual([undefined, true]);
    expect(pending(update("early", { title: "Other" }))).toEqual([true]);
  });

  it("puts a new task where the server would list it, if it has a day", () => {
    expect(ids([day, early, late], made({}))).toEqual(["day", "early", "new", "late"]);
    expect(ids([day], made({ dueDate: null }))).toEqual(["day"]);
    expect(ids([day], made({ dueDate: "2027-02-01" }))).toEqual(["day"]);
  });

  it("moves an updated task, also between with and without a time", () => {
    const untimed = update("late", { dueDate: "2026-12-30", dueTime: null });
    expect(ids([day, early, late], untimed)).toEqual(["late", "day", "early"]);
    expect(ids([day, early], update("day", { dueTime: "20:00" }))).toEqual(["early", "day"]);
  });

  it("takes out what leaves the range or loses its day", () => {
    expect(ids([early, late], update("early", { dueDate: "2027-01-04" }))).toEqual(["late"]);
    expect(ids([early, late], update("early", { dueDate: null }))).toEqual(["late"]);
  });

  it("keeps the number of days of a task over several days", () => {
    const span = task("span", "2026-12-29", { lastDate: "2026-12-30" });
    const moved = view({}, snapshot([span]), [update("span", { dueDate: "2027-01-01" })]);
    expect(moved.tasks[0]).toMatchObject({ date: "2027-01-01", lastDate: "2027-01-02" });
  });

  it("completes and trashes the subtasks too", () => {
    const parent = { id: "early", title: "early" };
    const sub = task("sub", "2026-12-31", { parent });
    const done = view({}, snapshot([early, sub]), [{ type: "complete", id: "early" }]);
    expect(done.tasks.map((entry) => entry.state)).toEqual(["done", "done"]);
    expect(ids([early, sub, day], { type: "trash", id: "early" })).toEqual(["day"]);
  });

  it("takes what got a time or is done off the list of those without one", () => {
    const waiting = { tasks: [{ ...day, dueDate: null }], total: 3 };
    const left = (change: Parameters<typeof view>[2][number]) =>
      view({}, snapshot([], { unplanned: waiting }), [change]).unplanned;
    expect(left(update("day", { dueTime: "09:00" }))).toEqual({ tasks: [], total: 2 });
    expect(left({ type: "complete", id: "day" })).toEqual({ tasks: [], total: 2 });
    expect(left(update("day", { title: "Other" }))).toBe(waiting);
  });
});

describe("a zone that the browser does not know", () => {
  it("is replaced, so that a pending change can be shown", () => {
    const unknown = { ...snapshot([early]), timeZone: "Mars/Olympus" };
    const shown = view({}, unknown, [update("early", { dueTime: "10:00" })]);
    expect(shown.timeZone).toBe("Europe/Berlin");
    expect(shown.tasks).toHaveLength(1);
  });
});

describe("the stored ranges", () => {
  it("shows the newer of the rendered and the stored state", () => {
    const store = keep({}, snapshot([late], { readAt: 5 }));
    expect(view(store, snapshot([early]), []).tasks).toEqual([late]);
    expect(view(store, snapshot([early], { readAt: 6 }), []).tasks).toEqual([early]);
    expect(keep(store, snapshot([early], { readAt: 4 }))).toBe(store);
  });

  it("has on a day what began the day before and lasts into it", () => {
    const night = task("night", "2026-12-30", { dueTime: "23:00:00", estimateMinutes: 120 });
    const evening = task("evening", "2026-12-30", { dueTime: "23:00:00", estimateMinutes: 60 });
    const store = keep({}, snapshot([night, evening]));
    const narrow = snapshot([], { readAt: 0, from: "2026-12-31", to: "2026-12-31" });
    expect(view(store, narrow, [], narrow).tasks).toEqual([night]);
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

import { describe, expect, it } from "vitest";

import type { TaskView } from "@/features/tasks/types";
import { instantOf } from "@/lib/due-date";

import { dueOf, todayRows } from "./model";

const zone = "Europe/Berlin";
const day = "2027-05-03";
const settings = { now: instantOf(day, "12:00", zone), timeZone: zone };

const task = (id: string, values: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
  notes: "",
  priority: "none",
  status: "open",
  dueDate: day,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 0,
  createdAt: "2027-01-01T00:00:00Z",
  version: 1,
  ...values,
});

const rows = (open: TaskView[], completed: TaskView[] = []) =>
  todayRows({ open, completed }, settings);
const ids = (list: ReturnType<typeof rows>["open"]) => list.map(({ task }) => task.id);

describe("todayRows", () => {
  it("puts overdue first, then what has no time, then the rest by time", () => {
    const open = rows([
      task("late", { dueTime: "18:00" }),
      task("untimed"),
      task("urgent", { priority: "high" }),
      task("early", { dueTime: "13:00" }),
      task("missed", { dueTime: "09:00" }),
      task("yesterday", { dueDate: "2027-05-02" }),
    ]).open;
    expect(ids(open)).toEqual(["yesterday", "missed", "urgent", "untimed", "early", "late"]);
  });

  it("has a row for each date of a series that is due", () => {
    const series = task("series", {
      recurrenceRule: "FREQ=DAILY",
      dueDate: "2027-05-02",
      dueDates: ["2027-05-02", day],
    });
    const open = rows([series]).open.map(({ task }) => [task.dueDate, task.occurrenceDate]);
    expect(open).toEqual([
      ["2027-05-02", "2027-05-02"],
      [day, day],
    ]);
    expect(rows([{ ...series, dueDates: [] }]).open).toEqual([]);
    // One that was just made is not asked about yet.
    expect(rows([task("new", { recurrenceRule: "FREQ=DAILY" })]).open[0]!.task).toMatchObject({
      occurrenceDate: day,
    });
  });

  it("lists a due subtask by itself, also of a task that is not due", () => {
    const parent = task("parent", {
      dueDate: "2027-06-01",
      subtasks: [
        task("due", { parentId: "parent" }),
        task("later", { parentId: "parent", dueDate: "2027-05-04" }),
        task("undated", { parentId: "parent", dueDate: null }),
        task("done", { parentId: "parent", status: "completed" }),
      ],
    });
    const { open, done } = rows([parent]);
    expect(ids(open)).toEqual(["due"]);
    expect(open[0]!.parent?.id).toBe("parent");
    expect(ids(done)).toEqual(["done"]);
  });

  it("leaves out what is not due, and what was completed on another day", () => {
    const { open, done } = rows(
      [task("later", { dueDate: "2027-05-04" }), task("undated", { dueDate: null })],
      [
        task("today", { status: "completed", completedAt: "2027-05-03T08:00:00Z" }),
        task("just", { status: "completed" }),
        task("before", { status: "completed", completedAt: "2027-05-02T08:00:00Z" }),
      ],
    );
    expect(open).toEqual([]);
    expect(ids(done)).toEqual(["today", "just"]);
  });

  it("orders by the clock on a day with a daylight saving change", () => {
    const changed = { now: instantOf("2027-03-28", "00:30", zone), timeZone: zone };
    const open = [
      task("four", { dueDate: "2027-03-28", dueTime: "04:00" }),
      task("one", { dueDate: "2027-03-28", dueTime: "01:00" }),
    ];
    expect(ids(todayRows({ open, completed: [] }, changed).open)).toEqual(["one", "four"]);
  });
});

describe("dueOf", () => {
  it("says the date of an earlier day, and else the time of today", () => {
    expect(dueOf(task("a", { dueDate: "2027-05-02", dueTime: "09:00" }), settings)).toEqual({
      overdue: true,
      since: "2027-05-02",
      at: undefined,
    });
    expect(dueOf(task("a", { dueTime: "13:00" }), settings)).toEqual({
      overdue: false,
      since: undefined,
      at: instantOf(day, "13:00", zone).getTime(),
    });
  });
});

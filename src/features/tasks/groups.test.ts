import { describe, expect, it } from "vitest";

import { today } from "@/lib/due-date";

import { groupTasks, toFilter } from "./groups";
import type { TaskView } from "./types";

const task = (id: string, more: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
  notes: "",
  priority: "none",
  status: "open",
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 1,
  createdAt: "2030-01-01T00:00:00.000Z",
  version: 1,
  ...more,
});

const groups = (tasks: TaskView[], day = "2030-05-10") =>
  groupTasks(tasks, day).map(({ group, tasks }) => [group, tasks.map(({ id }) => id)]);

describe("groupTasks", () => {
  it("puts overdue tasks to today, and leaves out empty groups", () => {
    const tasks = [
      task("later", { dueDate: "2030-05-11" }),
      task("today", { dueDate: "2030-05-10" }),
      task("overdue", { dueDate: "2029-12-31" }),
    ];
    expect(groups(tasks)).toEqual([
      ["today", ["overdue", "today"]],
      ["upcoming", ["later"]],
    ]);
    expect(groups([task("someday")])).toEqual([["none", ["someday"]]]);
    expect(groups([])).toEqual([]);
  });

  it("orders by date, time, priority and creation, with tasks without a time last", () => {
    const due = { dueDate: "2030-05-10" };
    const tasks = [
      task("new", { ...due, createdAt: "2030-02-01T00:00:00.000Z" }),
      task("old", due),
      task("low", { ...due, priority: "low" }),
      task("high", { ...due, priority: "high" }),
      task("noon", { ...due, dueTime: "12:00" }),
      task("morning", { ...due, dueTime: "09:00" }),
      task("yesterday", { dueDate: "2030-05-09" }),
    ];
    expect(groups(tasks)).toEqual([
      ["today", ["yesterday", "morning", "noon", "high", "low", "old", "new"]],
    ]);
  });

  it("orders tasks without a date by priority and creation", () => {
    const tasks = [
      task("b", { createdAt: "2030-02-01T00:00:00.000Z" }),
      task("a"),
      task("c", { priority: "medium", createdAt: "2030-03-01T00:00:00.000Z" }),
    ];
    expect(groups(tasks)).toEqual([["none", ["c", "a", "b"]]]);
  });

  it("changes at midnight in the time zone of the user", () => {
    const tasks = [task("a", { dueDate: "2030-05-11" })];
    const at = (instant: string) => groups(tasks, today(new Date(instant), "Europe/Berlin"))[0]![0];

    expect(at("2030-05-10T21:59:00Z")).toBe("upcoming");
    expect(at("2030-05-10T22:00:00Z")).toBe("today");
  });
});

it("toFilter falls back to all tasks", () => {
  expect([toFilter("none"), toFilter("upcoming"), toFilter("x"), toFilter(null)]).toEqual([
    "none",
    "upcoming",
    "all",
    "all",
  ]);
});

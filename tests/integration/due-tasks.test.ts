// The read of the tasks that are due in a range.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

const task = async (title: string, input: object = {}) =>
  value(await tasks.createTask(ui, { title, ...input }, db()));
const project = async (name: string) =>
  value(await projects.createProject(ui, { name, color: "#112233" }, db()));
const due = async (from: string, to: string) =>
  value(await tasks.listDueTasks(ui, { from, to }, db()));
const titles = (items: { title: string }[]) => items.map(({ title }) => title);

describe("listDueTasks", () => {
  it("has both days of the range, over the turn of the year, in order", async () => {
    await task("before", { dueDate: "2026-12-30" });
    await task("late", { dueDate: "2026-12-31", dueTime: "18:00" });
    await task("early", { dueDate: "2026-12-31", dueTime: "08:00" });
    await task("whole day", { dueDate: "2026-12-31" });
    await task("last", { dueDate: "2027-01-01" });
    await task("after", { dueDate: "2027-01-02" });
    await task("undated");

    expect(titles(await due("2026-12-31", "2027-01-01"))).toEqual([
      "whole day",
      "early",
      "late",
      "last",
    ]);
  });

  it("brings the project and subtasks, but nothing done, trashed or archived", async () => {
    const dueDate = "2027-03-01";
    const garden = await project("Garden");
    const cellar = await project("Cellar");
    const parent = await task("Parent", { projectId: garden.id, dueDate, priority: "high" });
    await task("Child", { parentId: parent.id, dueDate });
    await task("Inbox", { dueDate });
    await task("Archived", { projectId: cellar.id, dueDate });
    value(await projects.archiveProject(ui, cellar.id, {}, db()));
    const done = await task("Done", { dueDate });
    value(await tasks.completeTask(ui, done.id, {}, db()));
    const trashed = await task("Trashed", { dueDate });
    value(await tasks.trashTask(ui, trashed.id, {}, db()));

    const found = await due(dueDate, dueDate);

    expect(titles(found).sort()).toEqual(["Child", "Inbox", "Parent"]);
    expect(found.find(({ title }) => title === "Parent")).toEqual({
      id: parent.id,
      title: "Parent",
      dueDate,
      dueTime: null,
      projectId: garden.id,
      projectName: "Garden",
      projectColor: "#112233",
      priority: "high",
      version: parent.version,
      estimateMinutes: null,
      completed: false,
      repeats: false,
    });
    expect(found.find(({ title }) => title === "Inbox")).toMatchObject({
      projectId: null,
      projectName: null,
      projectColor: null,
    });
  });

  it("brings completed ones when asked, in the same order, with what a calendar needs", async () => {
    const dueDate = "2027-03-01";
    await task("late", { dueDate, dueTime: "18:00" });
    const done = await task("done", { dueDate, dueTime: "08:00", estimateMinutes: 45 });
    value(await tasks.completeTask(ui, done.id, {}, db()));
    await task("weekly", { dueDate, recurrenceRule: "FREQ=WEEKLY" });
    const trashed = await task("trashed", { dueDate });
    value(await tasks.completeTask(ui, trashed.id, {}, db()));
    value(await tasks.trashTask(ui, trashed.id, {}, db()));

    const range = { from: dueDate, to: dueDate };
    const found = value(await tasks.listDueTasks(ui, range, db(), { completed: true }));

    expect(found).toMatchObject([
      { title: "weekly", completed: false, repeats: true, estimateMinutes: null },
      { title: "done", completed: true, repeats: false, estimateMinutes: 45 },
      { title: "late", completed: false },
    ]);
    expect(titles(await due(dueDate, dueDate))).toEqual(["weekly", "late"]);
  });

  describe("a weekly task of Mondays at 17:00 that is moved, then completed", () => {
    // Far ahead, so that today plays no part. 2031-03-17 is a Monday.
    async function moved(dueDate: string) {
      const weekly = await task("Report", {
        dueDate: "2031-03-17",
        dueTime: "17:00",
        recurrenceRule: "FREQ=WEEKLY",
      });
      const changed = value(
        await tasks.updateTask(
          ui,
          weekly.id,
          { dueDate, dueTime: "18:00", estimateMinutes: 60, expectedVersion: weekly.version },
          db(),
        ),
      );
      expect(changed).toMatchObject({
        dueDate,
        recurrenceRule: "FREQ=WEEKLY",
        recurrenceStart: "2031-03-17",
      });
      const completed = await tasks.completeTask(ui, weekly.id, {}, db());
      if (completed.status !== "ok") throw new Error(completed.status);
      const [next] = value(
        await tasks.listDueTasks(
          ui,
          { from: completed.nextOccurrence!.dueDate!, to: completed.nextOccurrence!.dueDate! },
          db(),
        ),
      );
      return next;
    }

    // The series keeps its days. Time and length are copied from the moved one.
    it.each([
      ["a day later", "2031-03-18", "2031-03-24"],
      ["past the next Monday", "2031-03-25", "2031-03-31"],
      ["a day earlier", "2031-03-16", "2031-03-17"],
    ])("goes on after the moved date: %s", async (_name, to, expected) => {
      expect(await moved(to)).toMatchObject({
        dueDate: expected,
        dueTime: "18:00:00",
        estimateMinutes: 60,
      });
    });
  });

  it.each([
    { from: "2027-03-02", to: "2027-03-01" },
    { from: "2027-01-01", to: "2027-04-11" },
    { from: "2027-02-29", to: "2027-03-01" },
    { from: "3000-01-01", to: "3000-01-02" },
    { from: "2027-03-01" },
  ])("refuses the range %o", async (range) => {
    expect(await tasks.listDueTasks(ui, range, db())).toMatchObject({
      status: "invalid",
      reason: "invalid_input",
    });
  });
});

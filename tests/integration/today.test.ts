// The list of today and "tomorrow" against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: ServiceDatabase;
beforeAll(async () => {
  database = await openServiceDatabase();
  await query(`insert into users (id, username, password_hash) values ('${userId}', 'demo', 'no-login')`);
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await setZone("Europe/Berlin");
});

const h = helpers(() => database);
const { db, query, done, task, project, getTask, undone } = h;
const setZone = (zone: string) => query(`update users set timezone = '${zone}'`);

const listed = async (now: string) =>
  value(await tasks.listToday(ui, { now: new Date(now) }, db()));
const titles = async (now: string) => (await listed(now)).open.map(({ title }) => title).sort();
const completeAt = async (id: string, instant: string) => {
  value(await tasks.completeTask(ui, id, {}, db()));
  await query(`update tasks set completed_at = '${instant}' where id = '${id}'`);
};

describe("the list of today", () => {
  const noon = "2027-05-03T10:00:00Z";

  it("has what is overdue or due today", async () => {
    await task({ title: "Overdue", dueDate: "2027-05-01" });
    await task({ title: "Due", dueDate: "2027-05-03", dueTime: "09:00" });
    await task({ title: "Due tomorrow", dueDate: "2027-05-04" });
    await task({ title: "Without a date" });

    expect(await titles(noon)).toEqual(["Due", "Overdue"]);
  });

  it("goes by the day of the user, also around midnight", async () => {
    await task({ title: "Second", dueDate: "2027-05-02" });
    await task({ title: "Third", dueDate: "2027-05-03" });

    // 23:59 and 00:00 in Berlin.
    expect(await titles("2027-05-02T21:59:00Z")).toEqual(["Second"]);
    expect(await titles("2027-05-02T22:00:00Z")).toEqual(["Second", "Third"]);
    await setZone("Asia/Tokyo");
    expect(await titles("2027-05-02T15:00:00Z")).toEqual(["Second", "Third"]);
  });

  it.each([
    ["2027-03-28", "2027-03-27T22:59:00Z", "2027-03-27T23:00:00Z", "2027-03-28T22:00:00Z"],
    ["2027-10-31", "2027-10-30T21:59:00Z", "2027-10-30T22:00:00Z", "2027-10-31T23:00:00Z"],
  ])("counts the whole day with a clock change, %s", async (day, before, first, next) => {
    await task({ title: "Due", dueDate: day });
    expect(await titles(before)).toEqual([]);
    expect(await titles(first)).toEqual(["Due"]);
    const completed = await task({ title: "Done" });
    await completeAt(completed.id, new Date(Date.parse(next) - 60_000).toISOString());
    expect((await listed(first)).completed.map(({ title }) => title)).toEqual(["Done"]);
    expect((await listed(next)).completed).toEqual([]);
  });

  it("has a task for its subtask, and what was completed today", async () => {
    const parent = await task({ title: "Parent" });
    await task({ title: "Child", parentId: parent.id, dueDate: "2027-05-03" });
    const other = await task({ title: "Other parent" });
    await task({ title: "Child", parentId: other.id, dueDate: "2027-05-03" });
    const half = await task({ title: "Half done" });
    const step = await task({ title: "Step", parentId: half.id });
    await completeAt(step.id, noon);
    const yesterday = await task({ title: "Yesterday", dueDate: "2027-05-01" });
    await completeAt(yesterday.id, "2027-05-02T12:00:00Z");
    const today = await task({ title: "Today" });
    await completeAt(today.id, noon);

    const list = await listed(noon);
    expect(list.open.map(({ title }) => title).sort()).toEqual([
      "Half done",
      "Other parent",
      "Parent",
    ]);
    expect(list.completed.map(({ title }) => title)).toEqual(["Today"]);
    expect(list.subtasks).toHaveLength(3);
  });

  it("says that there are more than it lists", async () => {
    await query(`insert into tasks (title, due_date, position)
      select 'Task ' || n, date '2027-05-03', n from generate_series(1, 500) n`);
    expect(await listed(noon)).toMatchObject({ more: false });
    await task({ title: "One more", dueDate: "2027-05-03" });
    const list = await listed(noon);
    expect(list.open).toHaveLength(500);
    expect(list).toMatchObject({ more: true });
  });

  it("leaves out the trash and archived projects", async () => {
    const trashed = await task({ title: "Trashed", dueDate: "2027-05-03" });
    value(await tasks.trashTask(ui, trashed.id, {}, db()));
    const parent = await task({ title: "Parent" });
    const child = await task({ title: "Child", parentId: parent.id, dueDate: "2027-05-03" });
    value(await tasks.trashTask(ui, child.id, {}, db()));
    const archived = await project();
    await task({ title: "Archived", projectId: archived.id, dueDate: "2027-05-03" });
    await query(`update projects set archived_at = now() where id = '${archived.id}'`);

    expect(await titles(noon)).toEqual([]);
  });
});

describe("tomorrow", () => {
  const to = "2027-05-04";

  it("moves the due date and keeps the time, which one undo takes back", async () => {
    const item = await task({ dueDate: "2027-05-01", dueTime: "08:00" });

    const { changeId } = await done(tasks.updateTask(ui, item.id, { dueDate: to }, db()));
    expect(await getTask(item.id)).toMatchObject({ dueDate: to, dueTime: "08:00:00" });

    await undone(changeId);
    expect((await getTask(item.id)).dueDate).toBe("2027-05-01");
  });

  it("moves only one date of a repeating task", async () => {
    const item = await task({ dueDate: "2027-05-03", recurrenceRule: "FREQ=WEEKLY" });
    const input = { occurrenceDate: "2027-05-03", dueDate: to };
    await done(tasks.updateTask(ui, item.id, input, db()));
    expect(await getTask(item.id)).toMatchObject({
      dueDate: "2027-05-10",
      recurrenceStart: "2027-05-03",
      skippedDates: ["2027-05-03"],
    });
    expect(await query(`select due_date::text as due from tasks where series_id is not null`))
      .toEqual([{ due: to }]);
  });
});

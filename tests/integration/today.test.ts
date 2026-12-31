// The list of today and "tomorrow" against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadItem } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";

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
const { db, query, done, task, project, getTask, undone, auditCount } = h;
const setZone = (zone: string) => query(`update users set timezone = '${zone}'`);

const plan = async (taskId: string, start: string, minutes = 60) =>
  value(await blocks.createBlock(ui, { taskId, start, minutes }, db()));
const getBlock = async (id: string) => (await loadItem(db(), "time_block", id))!;
const starts = async (id: string) => (await getBlock(id)).startsAt.toISOString();

const listed = async (now: string) =>
  value(await tasks.listToday(ui, { now: new Date(now) }, db()));
const titles = async (now: string) => (await listed(now)).open.map(({ title }) => title).sort();
const completeAt = async (id: string, instant: string) => {
  value(await tasks.completeTask(ui, id, {}, db()));
  await query(`update tasks set completed_at = '${instant}' where id = '${id}'`);
};

describe("the list of today", () => {
  const noon = "2027-05-03T10:00:00Z";

  it("has what is overdue, due today or planned today, each once", async () => {
    await task({ title: "Overdue", dueDate: "2027-05-01" });
    const both = await task({ title: "Due and planned", dueDate: "2027-05-03" });
    await plan(both.id, "2027-05-03T09:00");
    await plan(both.id, "2027-05-03T15:00");
    const planned = await task({ title: "Planned", dueDate: "2027-05-09" });
    await plan(planned.id, "2027-05-03T17:00");
    const other = await task({ title: "Planned tomorrow" });
    await plan(other.id, "2027-05-04T09:00");
    await task({ title: "Due tomorrow", dueDate: "2027-05-04" });
    await task({ title: "Without a date" });

    expect(await titles(noon)).toEqual(["Due and planned", "Overdue", "Planned"]);
  });

  it("goes by the day of the user, also around midnight", async () => {
    await task({ title: "Third", dueDate: "2027-05-03" });
    const late = await task({ title: "Late block" });
    await plan(late.id, "2027-05-02T23:00");

    // 23:59 and 00:00 in Berlin.
    expect(await titles("2027-05-02T21:59:00Z")).toEqual(["Late block"]);
    expect(await titles("2027-05-02T22:00:00Z")).toEqual(["Third"]);
    await setZone("Asia/Tokyo");
    // The block is from 06:00 to 07:00 on the 3rd there.
    expect(await titles("2027-05-02T15:00:00Z")).toEqual(["Late block", "Third"]);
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
    const other = await task({ title: "Planned child" });
    const child = await task({ title: "Child", parentId: other.id });
    await plan(child.id, "2027-05-03T09:00");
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
      "Parent",
      "Planned child",
    ]);
    expect(list.completed.map(({ title }) => title)).toEqual(["Today"]);
    expect(list.subtasks).toHaveLength(3);
  });

  it("lets a task with an ended block go if something later is arranged", async () => {
    const due = await task({ title: "Due later", dueDate: "2027-05-04" });
    await plan(due.id, "2027-05-03T08:00");
    const once = await task({ title: "Planned again" });
    await plan(once.id, "2027-05-03T08:00");
    await plan(once.id, "2027-05-04T08:00");
    const twice = await task({ title: "Twice planned again" });
    await plan(twice.id, "2027-05-03T07:00");
    await plan(twice.id, "2027-05-03T09:00");
    await plan(twice.id, "2027-05-07T09:00");
    const only = await task({ title: "Nothing later" });
    await plan(only.id, "2027-05-02T08:00");
    await plan(only.id, "2027-05-03T08:00");
    const parent = await task({ title: "Parent" });
    const child = await task({ title: "Child", parentId: parent.id, dueDate: "2027-05-04" });
    await plan(child.id, "2027-05-03T08:00");
    const running = await task({ title: "Running", dueDate: "2027-05-04" });
    await plan(running.id, "2027-05-03T11:30");

    expect(await titles(noon)).toEqual(["Nothing later", "Running"]);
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

const addOne = (date: string) =>
  new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);

describe("tomorrow", () => {
  const to = "2027-05-04";
  /** 12:00 in Berlin on the 3rd. */
  const now = new Date("2027-05-03T10:00:00Z");

  /** The request as the view makes it: with the blocks of the day before `to`. */
  const request = async (id: string, date = to) => {
    const rows = await query<{ id: string; version: number }>(
      `select id, version from time_blocks where task_id = '${id}'
       and (starts_at at time zone 'Europe/Berlin')::date = date '${date}' - 1`,
    );
    return { to: date, expectedVersion: (await getTask(id)).version, blocks: rows };
  };
  const postpone = (id: string, input: object, at = now) =>
    blocks.postponeTask(ui, id, input, db(), at);

  it("moves the due date and keeps the time, and repeating it changes nothing", async () => {
    const item = await task({ dueDate: "2027-05-01", dueTime: "08:00" });
    const input = await request(item.id);
    await done(postpone(item.id, input));
    expect(await getTask(item.id)).toMatchObject({ dueDate: to, dueTime: "08:00:00" });
    const count = await auditCount();
    expect(await postpone(item.id, input)).toMatchObject({ status: "ok", changeId: null });
    expect(await auditCount()).toBe(count);
  });

  it("moves due date and coming blocks in one change, which one undo takes back", async () => {
    const item = await task({ dueDate: "2027-05-03" });
    const past = await plan(item.id, "2027-05-03T08:00");
    const running = await plan(item.id, "2027-05-03T11:30");
    const coming = await plan(item.id, "2027-05-03T16:00", 30);
    const input = await request(item.id);

    const { changeId } = await done(postpone(item.id, input));

    expect((await getTask(item.id)).dueDate).toBe(to);
    expect(await starts(past.id)).toBe("2027-05-03T06:00:00.000Z");
    expect(await starts(running.id)).toBe("2027-05-04T09:30:00.000Z");
    expect(await starts(coming.id)).toBe("2027-05-04T14:00:00.000Z");
    expect((await getBlock(coming.id)).endsAt.toISOString()).toBe("2027-05-04T14:30:00.000Z");
    expect(await postpone(item.id, input)).toMatchObject({ status: "ok", changeId: null });

    const back = await undone(changeId);
    expect((await getTask(item.id)).dueDate).toBe("2027-05-03");
    expect(await starts(running.id)).toBe("2027-05-03T09:30:00.000Z");
    expect(await starts(coming.id)).toBe("2027-05-03T14:00:00.000Z");
    // Redo.
    await undone(back.changeId);
    expect((await getTask(item.id)).dueDate).toBe(to);
    expect(await starts(coming.id)).toBe("2027-05-04T14:00:00.000Z");
  });

  it("is not repeated for a due task whose blocks are all over", async () => {
    const item = await task({ dueDate: "2027-05-03" });
    const past = await plan(item.id, "2027-05-03T08:00");
    const input = await request(item.id);
    await done(postpone(item.id, input));
    expect(await postpone(item.id, input)).toMatchObject({ status: "ok", changeId: null });
    expect(await starts(past.id)).toBe("2027-05-03T06:00:00.000Z");
  });

  it("moves only the block of a planned task, and the last one if all are over", async () => {
    const ahead = await task({ dueDate: "2027-05-10" });
    const block = await plan(ahead.id, "2027-05-03T15:00");
    await done(postpone(ahead.id, await request(ahead.id)));
    expect((await getTask(ahead.id)).dueDate).toBe("2027-05-10");
    expect(await starts(block.id)).toBe("2027-05-04T13:00:00.000Z");

    const over = await task();
    const first = await plan(over.id, "2027-05-03T07:00");
    const last = await plan(over.id, "2027-05-03T09:00");
    const input = await request(over.id);
    await done(postpone(over.id, input));
    expect(await starts(first.id)).toBe("2027-05-03T05:00:00.000Z");
    expect(await starts(last.id)).toBe("2027-05-04T07:00:00.000Z");
    expect(await postpone(over.id, input)).toMatchObject({ status: "ok", changeId: null });
    expect(await starts(first.id)).toBe("2027-05-03T05:00:00.000Z");
  });

  it.each([
    ["an ordinary night", "2027-05-02", "2027-05-03", "2027-05-04T21:00:00.000Z"],
    ["the night of a clock change", "2027-03-27", "2027-03-28", "2027-03-29T21:00:00.000Z"],
    ["the night after one", "2027-10-31", "2027-11-01", "2027-11-02T22:00:00.000Z"],
  ])("moves a block that runs over midnight to tomorrow, %s", async (_name, from, day, expected) => {
    const item = await task();
    const block = await plan(item.id, `${from}T23:00`, 120);
    const before = await getBlock(block.id);
    // 00:30 in Berlin, while it runs.
    const at = new Date(Date.parse(before.startsAt.toISOString()) + 5_400_000);
    const input = {
      to: addOne(day),
      expectedVersion: (await getTask(item.id)).version,
      blocks: [{ id: block.id, version: before.version }],
    };

    await done(postpone(item.id, input, at));
    const moved = await getBlock(block.id);
    expect(moved.startsAt.toISOString()).toBe(expected);
    expect(moved.endsAt.getTime() - moved.startsAt.getTime()).toBe(7_200_000);

    expect(await postpone(item.id, input, at)).toMatchObject({ status: "ok", changeId: null });
    expect(await starts(block.id)).toBe(expected);
  });

  it("refuses versions that are not the present ones", async () => {
    const item = await task({ dueDate: "2027-05-03" });
    const block = await plan(item.id, "2027-05-03T15:00");
    const input = await request(item.id);
    value(await blocks.updateBlock(ui, block.id, { minutes: 30 }, db()));
    expect(await postpone(item.id, input)).toMatchObject({ status: "conflict" });
    value(await tasks.updateTask(ui, item.id, { title: "New" }, db()));
    const stale = { ...(await request(item.id)), expectedVersion: input.expectedVersion };
    expect(await postpone(item.id, stale)).toMatchObject({ status: "conflict" });
    // A block that the caller has not seen.
    const unseen = { ...(await request(item.id)), blocks: [] };
    expect(await postpone(item.id, unseen)).toMatchObject({ status: "conflict" });
    expect((await getTask(item.id)).dueDate).toBe("2027-05-03");
  });

  it("refuses completed and trashed tasks", async () => {
    const completed = await task({ dueDate: "2027-05-03" });
    value(await tasks.completeTask(ui, completed.id, {}, db()));
    expect(await postpone(completed.id, await request(completed.id))).toMatchObject({
      status: "invalid",
      reason: "task_completed",
    });
    const trashed = await task({ dueDate: "2027-05-03" });
    value(await tasks.trashTask(ui, trashed.id, {}, db()));
    expect(await postpone(trashed.id, await request(trashed.id))).toEqual({
      status: "not_found",
    });
  });

  it("keeps the series of a repeating task", async () => {
    const item = await task({ dueDate: "2027-05-03", recurrenceRule: "FREQ=WEEKLY" });
    await done(postpone(item.id, await request(item.id)));
    expect(await getTask(item.id)).toMatchObject({
      dueDate: to,
      recurrenceRule: "FREQ=WEEKLY",
      recurrenceStart: "2027-05-03",
    });
  });

  it.each([
    // 02:30 does not exist on the 28th, and exists twice on the 31st.
    ["2027-03-28", "2027-03-27T02:30", "2027-03-28T01:30:00.000Z"],
    ["2027-10-31", "2027-10-30T02:30", "2027-10-31T00:30:00.000Z"],
    ["2027-03-28", "2027-03-27T09:00", "2027-03-28T07:00:00.000Z"],
  ])("keeps the wall time on to %s from %s", async (date, start, expected) => {
    const item = await task();
    const block = await plan(item.id, start);
    const at = new Date(`${start.slice(0, 10)}T00:00:00Z`);
    await done(postpone(item.id, await request(item.id, date), at));
    const moved = await getBlock(block.id);
    expect(moved.startsAt.toISOString()).toBe(expected);
    expect(moved.endsAt.getTime() - moved.startsAt.getTime()).toBe(3_600_000);
  });
});

// The rule of a task, and what the form shows of it. `series.test.ts` has the dates.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { previewDates } from "@/server/services/recurrence-preview";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const query = async (text: string) => (await database.pool.query(text)).rows;

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await query("delete from users");
  // Only the date is faked, so that the database driver keeps its timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const task = async (input: object = {}) =>
  value(await tasks.createTask(ui, { title: "Water the plants", ...input }, db()));
/** A task that is due today and repeats every week: 1 March 2027 is a Monday. */
const weekly = (input: object = {}) =>
  task({ dueDate: "2027-03-01", recurrenceRule: "FREQ=WEEKLY", ...input });
const update = async (id: string, input: object) => tasks.updateTask(ui, id, input, db());
const complete = async (id: string) => tasks.completeTask(ui, id, {}, db());
const count = async () => Number((await query("select count(*) from tasks"))[0].count);

const setTimeZone = (zone: string) =>
  query(
    `insert into users (id, username, password_hash, timezone) values ('${userId}', 'demo', 'placeholder', '${zone}')`,
  );

describe("the rule of a task", () => {
  it("is stored in one form, with the due date as its start", async () => {
    const created = await weekly({ recurrenceRule: "byday=we,mo;freq=weekly;interval=1" });

    expect(created).toMatchObject({
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE",
      recurrenceStart: "2027-03-01",
    });
  });

  it("starts again from a new date or rule", async () => {
    const created = await weekly();

    const postponed = await update(created.id, { dueDate: "2027-03-04" });
    expect(value(postponed)).toMatchObject({ recurrenceStart: "2027-03-04" });
    const same = await update(created.id, { recurrenceRule: "freq=weekly", title: "Renamed" });
    expect(value(same)).toMatchObject({ recurrenceStart: "2027-03-04" });
    const changed = await update(created.id, { recurrenceRule: "FREQ=DAILY" });
    expect(value(changed)).toMatchObject({ recurrenceStart: "2027-03-04" });
    const removed = await update(created.id, { recurrenceRule: null });
    expect(value(removed)).toMatchObject({ recurrenceRule: null, recurrenceStart: null });
  });

  it("goes with the due date", async () => {
    const created = await weekly({ dueTime: "08:00" });

    const cleared = await update(created.id, { dueDate: null });

    expect(value(cleared)).toMatchObject({
      dueTime: null,
      recurrenceRule: null,
      recurrenceStart: null,
    });
  });

  it("needs a due date and a task without parent", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id, dueDate: "2027-03-01" });
    const plain = await task();
    const invalid = (reason: string) => ({ status: "invalid", reason });
    const rule = { recurrenceRule: "FREQ=DAILY" };
    const due = { ...rule, dueDate: "2027-03-01" };
    const create = (input: object) => tasks.createTask(ui, { title: "New", ...input }, db());

    expect(await create(rule)).toEqual(invalid("recurrence_without_date"));
    expect(await create({ ...due, parentId: parent.id })).toEqual(invalid("recurrence_on_subtask"));
    expect(await update(plain.id, rule)).toEqual(invalid("recurrence_without_date"));
    expect(await update(child.id, rule)).toEqual(invalid("recurrence_on_subtask"));
    expect(await update((await weekly()).id, { ...rule, dueDate: null })).toEqual(
      invalid("recurrence_without_date"),
    );
    expect(await create({ ...due, recurrenceRule: "FREQ=DAILY;UNTIL=20270228" })).toEqual(
      invalid("recurrence_ends_before_start"),
    );
    expect(await create({ ...due, recurrenceRule: "FREQ=HOURLY" })).toEqual({
      status: "invalid",
      reason: "invalid_input",
      fields: ["recurrenceRule"],
      problem: "frequency",
    });
    expect(await update(plain.id, { recurrenceRule: "FREQ=DAILY;BYSETPOS=1" })).toMatchObject({
      problem: "unsupported_part",
    });
  });

  it("keeps a repeating task from becoming a subtask", async () => {
    const parent = await task();
    const repeating = await weekly();
    const move = () => tasks.moveTask(ui, repeating.id, { parentId: parent.id }, db());

    expect(await move()).toEqual({ status: "invalid", reason: "recurring_task_to_subtask" });
    // Also a completed one, which keeps its rule.
    await tasks.completeTask(ui, repeating.id, { wholeSeries: true }, db());
    expect(await move()).toMatchObject({ reason: "recurring_task_to_subtask" });
  });
});

describe("the dates that the form shows", () => {
  it.each([
    ["FREQ=MONTHLY;BYMONTHDAY=31", ["2027-03-31", "2027-05-31", "2027-07-31"]],
    ["FREQ=WEEKLY;COUNT=2", ["2027-03-08"]],
    ["FREQ=DAILY;UNTIL=20270301", []],
  ])("previews the dates of %s", async (rule, dates) => {
    const series = { rule, start: "2027-03-01", dueDate: "2027-03-01" };

    expect(await previewDates(ui, series, db())).toEqual({ dates });
  });

  it("previews no date before today in the time zone of the user", async () => {
    await setTimeZone("Pacific/Kiritimati");
    const series = { rule: "FREQ=DAILY", start: "2027-02-01", dueDate: "2027-02-01" };

    expect(await previewDates(ui, series, db())).toMatchObject({
      dates: ["2027-03-02", "2027-03-03", "2027-03-04"],
    });
  });
});

describe("a series in a list", () => {
  it("keeps its place, and a task can go between it and its completed date", async () => {
    await task({ title: "before" });
    const series = await weekly({ title: "repeating" });
    await task({ title: "after" });
    value(await complete(series.id));
    const moved = await task({ title: "moved" });
    value(await tasks.moveTask(ui, moved.id, { after: series.id }, db()));

    const all = value(await tasks.listTasks(ui, { projectId: null }, db()));
    expect(all.filter((item) => item.status === "open").map((item) => item.title)).toEqual([
      "before",
      "repeating",
      "moved",
      "after",
    ]);
    expect(new Set(all.map((item) => item.position)).size).toBe(all.length);
  });

  it("is created once", async () => {
    const id = "0198a000-0000-7000-8000-000000000001";
    const input = { id, dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" };
    await task(input);

    expect(await tasks.createTask(ui, { title: "x", ...input }, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
  });
});

describe("starting the series again", () => {
  it("does not restart behind the end of the rule", async () => {
    const first = await weekly({ recurrenceRule: "FREQ=DAILY;UNTIL=20270310" });

    expect(await update(first.id, { dueDate: "2027-03-20", restartSeries: true })).toMatchObject({
      reason: "recurrence_ends_before_start",
    });
  });
});

describe("a stored rule that cannot be calculated", () => {
  it("lets the task be completed and says why nothing follows", async () => {
    const first = await weekly();
    await query(`update tasks set recurrence_rule = 'FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO'`);

    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await complete(first.id);
      expect(result).toMatchObject({ status: "ok", ruleUnsupported: true });
    }
    expect(await count()).toBe(1);
  });
});

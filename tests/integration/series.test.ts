// A series is one task. A date becomes a task of its own only when something
// happens to it alone.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { listCalendarTasks, listDueToday } from "@/server/services/calendar";
import { listDates } from "@/server/services/series-tasks";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";
import { undoChange } from "@/server/services/undo";

import { ui, userId } from "./support/authors";
import { openServiceDatabase, value } from "./support/services";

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
  await query(
    `insert into users (id, username, password_hash, timezone)
     values ('${userId}', 'demo', 'x', 'Europe/Berlin')`,
  );
  // Only the date is faked, so that the database driver keeps its timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const create = async (input: object = {}) =>
  value(await tasks.createTask(ui, { title: "Water the plants", ...input }, db()));
/** Mondays from 1 March 2027. */
const weekly = (input: object = {}) =>
  create({ dueDate: "2027-03-01", recurrenceRule: "FREQ=WEEKLY", ...input });
const get = async (id: string) => value(await tasks.getTask(ui, id, db()));
const complete = (id: string, input: object) => tasks.completeTask(ui, id, input, db());
const done = async (id: string, date: string) => {
  const result = await complete(id, { occurrenceDate: date });
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result;
};
const undo = async (changeId: string | null | undefined) => {
  const result = await undoChange(ui, changeId!, db());
  expect(result).toMatchObject({ status: "ok" });
  return result as { changeId: string };
};
const march = async (from = "2027-03-01", to = "2027-03-31") =>
  value(await listCalendarTasks(ui, { from, to }, db())).map(
    (entry) => `${entry.date} ${entry.state}${entry.occurrenceDate ? "" : " single"}`,
  );
/** Every task, also in the trash, without what changes with each write. */
const state = () =>
  query(
    `select id, title, status, deleted_at is not null as trashed, parent_id,
       due_date::text, last_date::text, skipped_dates::text, series_id, occurrence_date::text
     from tasks order by id`,
  );

describe("completing one date", () => {
  it("makes it a task of its own, and one undo and redo take all of it", async () => {
    const series = await weekly({ tagNames: ["home"], notes: "All of them" });
    await create({ title: "Balcony", parentId: series.id });
    const before = await state();

    const result = await done(series.id, "2027-03-01");
    expect(result.value).toMatchObject({
      status: "open",
      dueDate: "2027-03-08",
      skippedDates: ["2027-03-01"],
    });
    const copy = await get(result.occurrence!.id);
    expect(copy).toMatchObject({
      status: "completed",
      dueDate: "2027-03-01",
      seriesId: series.id,
      occurrenceDate: "2027-03-01",
      recurrenceRule: null,
      notes: "All of them",
      tagIds: series.tagIds,
    });
    const subtasks = value(await tasks.listTasks(ui, { parentId: copy.id }, db()));
    expect(subtasks).toMatchObject([{ title: "Balcony", status: "completed" }]);
    const own = value(await tasks.listTasks(ui, { parentId: series.id }, db()));
    expect(own).toMatchObject([{ status: "open", dueDate: null }]);
    expect(await march()).toEqual([
      "2027-03-01 done single",
      "2027-03-08 open",
      "2027-03-15 open",
      "2027-03-22 open",
      "2027-03-29 open",
    ]);

    const after = await state();
    const undone = await undo(result.changeId);
    const reverted = await state();
    expect(reverted.filter((task) => !task.trashed)).toEqual(before);
    await undo(undone.changeId);
    expect(await state()).toEqual(after);
  });

  it("writes once for repeated and parallel requests, and says the same", async () => {
    const series = await weekly();
    const input = { occurrenceDate: "2027-03-08", expectedVersion: series.version };
    const results = await Promise.all([complete(series.id, input), complete(series.id, input)]);
    const again = await complete(series.id, input);

    expect([...results, again].map((result) => result.status)).toEqual(["ok", "ok", "ok"]);
    const ids = [...results, again].map((result) => (result as { occurrence?: { id: string } })
      .occurrence!.id);
    expect(new Set(ids).size).toBe(1);
    expect(await query("select 1 from tasks")).toHaveLength(2);
    // A date to come is only skipped.
    expect(await get(series.id)).toMatchObject({
      dueDate: "2027-03-01",
      skippedDates: ["2027-03-08"],
    });
  });

  it("refuses a date that the series has not, and an old version", async () => {
    const series = await weekly();
    expect(await complete(series.id, { occurrenceDate: "2027-03-02" })).toMatchObject({
      status: "invalid",
      reason: "not_an_occurrence",
    });
    await done(series.id, "2027-03-01");
    const stale = { occurrenceDate: "2027-03-08", expectedVersion: series.version };
    expect(await complete(series.id, stale)).toMatchObject({ status: "conflict" });
  });

  it("completes the series with its last date, and with `wholeSeries`", async () => {
    const short = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=2" });
    await done(short.id, "2027-03-01");
    const last = await done(short.id, "2027-03-08");
    expect(last).toMatchObject({ seriesEnded: true, value: { status: "completed" } });
    expect(await march()).toEqual(["2027-03-01 done single", "2027-03-08 done single"]);
    // The ended series is not listed beside the tasks of its dates.
    const inbox = value(await tasks.listTasksByStatus(ui, { projectId: null }, db()));
    expect(inbox.completed.map((task) => task.occurrenceDate).sort()).toEqual([
      "2027-03-01",
      "2027-03-08",
    ]);
    expect(inbox.completedTotal).toBe(2);
    const today = value(await tasks.listToday(ui, {}, db()));
    expect(today.completed.map((task) => task.id)).not.toContain(short.id);
    const due = value(await listDueToday(ui, db()));
    expect(due.completed.map((entry) => entry.id)).not.toContain(short.id);

    const long = await weekly();
    value(await complete(long.id, { wholeSeries: true }));
    expect(await get(long.id)).toMatchObject({ status: "completed", dueDate: "2027-03-01" });
  });
});

describe("one date alone", () => {
  it("is moved without the series", async () => {
    const series = await weekly({ dueTime: "09:00" });
    const result = await tasks.updateTask(
      ui,
      series.id,
      { occurrenceDate: "2027-03-08", dueDate: "2027-03-10", expectedVersion: series.version },
      db(),
    );
    value(result);
    expect(await march("2027-03-08", "2027-03-15")).toEqual([
      "2027-03-10 open single",
      "2027-03-15 open",
    ]);
    // The same request again writes nothing.
    const again = await tasks.updateTask(
      ui,
      series.id,
      { occurrenceDate: "2027-03-08", dueDate: "2027-03-10", expectedVersion: series.version },
      db(),
    );
    expect(again).toMatchObject({ status: "ok", changeId: null });
    await undo((result as { changeId: string }).changeId);
    expect(await march("2027-03-08", "2027-03-15")).toEqual([
      "2027-03-08 open",
      "2027-03-15 open",
    ]);
  });

  it("is left out, and comes back with undo", async () => {
    const series = await weekly();
    const result = await tasks.skipOccurrence(
      ui,
      series.id,
      { occurrenceDate: "2027-03-01" },
      db(),
    );
    expect(result).toMatchObject({ status: "ok", value: { dueDate: "2027-03-08" } });
    expect(await march("2027-03-01", "2027-03-08")).toEqual(["2027-03-08 open"]);
    await undo((result as { changeId: string }).changeId);
    expect(await march("2027-03-01", "2027-03-08")).toEqual([
      "2027-03-01 open",
      "2027-03-08 open",
    ]);
  });

  it("goes into the trash and back, without being shown twice", async () => {
    const series = await weekly();
    const result = await tasks.trashTask(ui, series.id, { occurrenceDate: "2027-03-08" }, db());
    const id = (result as { occurrence: { id: string } }).occurrence.id;
    expect(await march("2027-03-08", "2027-03-14")).toEqual([]);
    value(await tasks.restoreTask(ui, id, {}, db()));
    expect(await march("2027-03-08", "2027-03-14")).toEqual(["2027-03-08 open single"]);
  });

  it("stays when the series goes into the trash, and comes back", async () => {
    const series = await weekly();
    await done(series.id, "2027-03-01");
    value(await tasks.trashTask(ui, series.id, {}, db()));
    expect(await march()).toEqual(["2027-03-01 done single"]);
    value(await tasks.restoreTask(ui, series.id, {}, db()));
    expect(await march()).toHaveLength(5);
    // Deleting the series for good leaves the date as a task of its own.
    value(await tasks.trashTask(ui, series.id, {}, db()));
    const { entries } = value(await trash.listTrash(ui, {}, db()));
    const { mark } = entries.find((entry) => entry.id === series.id)!;
    value(await trash.deleteTaskForGood(ui, series.id, { mark }, db()));
    expect(await query("select series_id, status from tasks")).toEqual([
      { series_id: null, status: "completed" },
    ]);
  });

  it("can be reopened", async () => {
    const series = await weekly();
    const { occurrence } = await done(series.id, "2027-03-01");
    value(await tasks.reopenTask(ui, series.id, { occurrenceDate: "2027-03-01" }, db()));
    expect(await get(occurrence!.id)).toMatchObject({ status: "open" });
    expect(await get(series.id)).toMatchObject({ dueDate: "2027-03-08" });
  });
});

describe("the whole series", () => {
  it("keeps its left out dates that a new rule still has", async () => {
    const series = await weekly();
    for (const date of ["2027-03-15", "2027-03-22"]) {
      value(await tasks.skipOccurrence(ui, series.id, { occurrenceDate: date }, db()));
    }
    const changed = value(
      await tasks.updateTask(
        ui,
        series.id,
        {
          recurrenceRule: "FREQ=WEEKLY;INTERVAL=2",
          expectedVersion: (await get(series.id)).version,
        },
        db(),
      ),
    );
    expect(changed.skippedDates).toEqual(["2027-03-15"]);
    const cleared = value(
      await tasks.updateTask(
        ui,
        series.id,
        { recurrenceRule: null, expectedVersion: changed.version },
        db(),
      ),
    );
    expect(cleared.skippedDates).toEqual([]);
  });

  it("takes whole days, which move with each date", async () => {
    const series = await weekly({ lastDate: "2027-03-02" });
    await done(series.id, "2027-03-01");
    expect(await get(series.id)).toMatchObject({ dueDate: "2027-03-08", lastDate: "2027-03-09" });
  });

  it("refuses whole days with a time or before the first day", async () => {
    const input = { title: "Trip", dueDate: "2027-03-05", lastDate: "2027-03-04" };
    expect(await tasks.createTask(ui, input, db())).toMatchObject({
      reason: "last_date_before_date",
    });
    expect(
      await tasks.createTask(ui, { ...input, lastDate: "2027-03-06", dueTime: "09:00" }, db()),
    ).toMatchObject({ reason: "last_date_with_time" });
  });

  it("stays at 09:00 when the clocks change", async () => {
    await weekly({ dueTime: "09:00", recurrenceRule: "FREQ=DAILY", dueDate: "2027-03-27" });
    const entries = value(
      await listCalendarTasks(ui, { from: "2027-03-27", to: "2027-03-29" }, db()),
    );
    expect(entries.map((entry) => entry.dueTime)).toEqual(Array(3).fill("09:00:00"));
  });

  it("is due today with its last missed date and today's", async () => {
    await weekly({ dueDate: "2027-02-08", recurrenceRule: "FREQ=WEEKLY" });
    const found = value(await listDueToday(ui, db()));
    expect(found.due.map(({ date, state }) => `${date} ${state}`)).toEqual([
      "2027-02-22 missed",
      "2027-03-01 open",
    ]);
  });

  it("reads quickly, also many old daily series", async () => {
    await query(
      `insert into tasks (title, due_date, recurrence_rule, recurrence_start, position)
       select 'Series ' || n, '2022-01-01', 'FREQ=DAILY', '2022-01-01', n
       from generate_series(1, 100) n`,
    );
    const started = performance.now();
    const range = { from: "2027-03-01", to: "2027-04-11" };
    expect(value(await listCalendarTasks(ui, range, db()))).toHaveLength(4200);
    const calendar = performance.now() - started;
    value(await listDueToday(ui, db()));
    const today = performance.now() - started - calendar;
    console.info(
      `calendar of 42 days, 100 series of 5 years: ${calendar.toFixed(0)} ms, ` +
        `due today: ${today.toFixed(0)} ms`,
    );
    expect(calendar).toBeLessThan(10_000);
  });
});

describe("a date to come", () => {
  it("leaves today open when tomorrow is ticked", async () => {
    const daily = await weekly({ recurrenceRule: "FREQ=DAILY" });
    await done(daily.id, "2027-03-02");
    const found = value(await listDueToday(ui, db()));
    expect(found.due.map(({ date }) => date)).toEqual(["2027-03-01"]);
  });

  it("leaves the series open while any date is", async () => {
    const short = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=3" });
    await done(short.id, "2027-03-15");
    expect(await get(short.id)).toMatchObject({ status: "open", dueDate: "2027-03-01" });
    expect(await march()).toEqual([
      "2027-03-01 open",
      "2027-03-08 open",
      "2027-03-15 done single",
    ]);
    // Also when the last one is today and earlier ones are missed.
    vi.setSystemTime(new Date("2027-03-15T12:00:00Z"));
    const other = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=3" });
    await done(other.id, "2027-03-15");
    expect(await get(other.id)).toMatchObject({ status: "open", dueDate: "2027-03-01" });
  });

  it("keeps the missed dates of a series that is completed", async () => {
    const series = await weekly();
    vi.setSystemTime(new Date("2027-03-16T12:00:00Z"));
    await done(series.id, "2027-03-15");
    value(await tasks.completeTask(ui, series.id, { wholeSeries: true }, db()));
    expect(await march()).toEqual([
      "2027-03-01 missed",
      "2027-03-08 missed",
      "2027-03-15 done single",
      "2027-03-22 done",
    ]);
  });
});

describe("whole days in a series", () => {
  it("are missed only after the last one", async () => {
    await weekly({ lastDate: "2027-03-03" });
    vi.setSystemTime(new Date("2027-03-03T12:00:00Z"));
    expect(await march("2027-03-01", "2027-03-07")).toEqual(["2027-03-01 open"]);
    const found = value(await listDueToday(ui, db()));
    expect(found.due).toMatchObject([{ date: "2027-03-01", state: "open", overdue: false }]);
    vi.setSystemTime(new Date("2027-03-04T12:00:00Z"));
    expect(await march("2027-03-01", "2027-03-07")).toEqual(["2027-03-01 missed"]);
  });
});

describe("one date called again", () => {
  it("names the task in the trash, or says that the date is left out", async () => {
    const series = await weekly();
    const trashIt = () =>
      tasks.trashTask(ui, series.id, { occurrenceDate: "2027-03-08" }, db());
    const first = await trashIt();
    const again = await trashIt();
    expect(again).toMatchObject({
      status: "ok",
      changeId: null,
      occurrence: (first as { occurrence: object }).occurrence,
    });
    value(await tasks.skipOccurrence(ui, series.id, { occurrenceDate: "2027-03-15" }, db()));
    const left = await tasks.trashTask(ui, series.id, { occurrenceDate: "2027-03-15" }, db());
    expect(left).toMatchObject({ status: "ok", leftOut: true, changeId: null });
    expect((await get(series.id)).deletedAt).toBeNull();
  });
});

describe("a series that ends with dates still open", () => {
  it("stays open when the shown last one is completed, and names the next", async () => {
    vi.setSystemTime(new Date("2028-01-02T12:00:00Z"));
    const series = await create({
      dueDate: "2027-12-14",
      recurrenceRule: "FREQ=WEEKLY;UNTIL=20271228",
    });
    expect(listDates(await get(series.id), "2028-01-02")).toEqual({
      shownDate: "2027-12-28",
      nextShownDate: "2027-12-21",
    });
    await done(series.id, "2027-12-28");
    expect(await get(series.id)).toMatchObject({ status: "open", dueDate: "2027-12-14" });
  });
});

describe("a converted series", () => {
  /** Mondays since January, with what is before today done, as the conversion leaves it. */
  async function converted() {
    const series = await weekly({ dueDate: "2027-03-01", tagNames: ["home"] });
    await query(
      `update tasks set recurrence_start = '2027-02-01', done_before = '2027-03-01'
       where id = '${series.id}'`,
    );
    return get(series.id);
  }
  const past = () => march("2027-02-01", "2027-02-28");
  const done4 = ["01", "08", "15", "22"].map((day) => `2027-02-${day} done`);
  const change = async (input: object) => {
    const series = await converted();
    const result = await tasks.updateTask(
      ui,
      series.id,
      { ...input, expectedVersion: series.version },
      db(),
    );
    value(result);
    return { series, changeId: (result as { changeId: string }).changeId };
  };

  it.each([
    ["rule", { recurrenceRule: "FREQ=DAILY" }],
    ["day", { dueDate: "2027-03-03" }],
    ["rule, which is removed", { recurrenceRule: null }],
  ])("keeps its past when its %s changes, and one undo takes it back", async (_, input) => {
    const { series, changeId } = await change(input);
    expect(await past()).toEqual(done4);
    expect(value(await listDueToday(ui, db())).completed).toEqual([]);
    await undo(changeId);
    expect(await past()).toEqual(done4);
    expect(await get(series.id)).toMatchObject({
      recurrenceRule: "FREQ=WEEKLY",
      recurrenceStart: "2027-02-01",
      dueDate: "2027-03-01",
    });
    expect((await state()).filter((task) => !task.trashed)).toHaveLength(1);
  });

  it("keeps its start when only the end of the rule changes", async () => {
    const { series } = await change({ recurrenceRule: "FREQ=WEEKLY;UNTIL=20270510" });
    expect(await get(series.id)).toMatchObject({ recurrenceStart: "2027-02-01" });
    expect(await query("select 1 from tasks")).toHaveLength(1);
    expect(await past()).toEqual(done4);
  });

  it("counts a new end after some dates from the first open one", async () => {
    await change({ recurrenceRule: "FREQ=WEEKLY;COUNT=2" });
    expect(await past()).toEqual(done4);
    expect(await march()).toEqual(["2027-03-01 open", "2027-03-08 open"]);
  });

  it("keeps a left out date left out when the end moves back and forth", async () => {
    const series = await converted();
    value(await tasks.trashTask(ui, series.id, { occurrenceDate: "2027-03-15" }, db()));
    for (const until of ["20270310", "20270331"]) {
      const { version } = await get(series.id);
      const input = { recurrenceRule: `FREQ=WEEKLY;UNTIL=${until}`, expectedVersion: version };
      value(await tasks.updateTask(ui, series.id, input, db()));
    }
    expect(await march()).toEqual(
      ["01", "08", "22", "29"].map((day) => `2027-03-${day} open`),
    );
    expect(await get(series.id)).toMatchObject({ recurrenceStart: "2027-02-01" });
  });

  it("does not count a running date of several days as done when it changes", async () => {
    const series = await weekly({ dueDate: "2027-02-28", lastDate: "2027-03-02" });
    await query(
      `update tasks set recurrence_start = '2027-02-21', done_before = '2027-03-01'
       where id = '${series.id}'`,
    );
    const { version } = await get(series.id);
    const input = { recurrenceRule: "FREQ=WEEKLY;INTERVAL=2", expectedVersion: version };
    value(await tasks.updateTask(ui, series.id, input, db()));
    expect(await march("2027-02-15", "2027-03-15")).toEqual([
      "2027-02-21 done",
      "2027-02-28 open",
      "2027-03-14 open",
    ]);
    expect(await get(series.id)).toMatchObject({ doneBefore: null });
  });

  it("is found by its first date, also before the start of the rule", async () => {
    const series = await converted();
    await query(
      `update tasks set recurrence_start = '2027-04-05', due_date = '2027-03-03',
         done_before = null where id = '${series.id}'`,
    );
    expect(await march("2027-03-01", "2027-03-07")).toEqual(["2027-03-03 open"]);
  });

  it("is not reopened without an open date", async () => {
    const series = await converted();
    await query(
      `update tasks set recurrence_rule = 'FREQ=WEEKLY;COUNT=4', status = 'completed',
         completed_at = now(), due_date = '2027-02-22' where id = '${series.id}'`,
    );
    expect(await tasks.reopenTask(ui, series.id, {}, db())).toMatchObject({
      status: "invalid",
      reason: "series_ended",
    });
  });
});

describe("a series that starts again", () => {
  it("does not start on a date that is a task of its own", async () => {
    const series = await weekly();
    await done(series.id, "2027-03-08");
    const input = { dueDate: "2027-03-08", restartSeries: true };
    const saved = value(await tasks.updateTask(ui, series.id, input, db()));
    expect(saved).toMatchObject({ dueDate: "2027-03-15", skippedDates: ["2027-03-08"] });
    expect(await march("2027-03-08", "2027-03-15")).toEqual([
      "2027-03-08 done single",
      "2027-03-15 open",
    ]);
  });
});

it("keeps a date that is a task of its own left out, wherever the series moves", async () => {
  const series = await weekly({ dueDate: "2027-03-13" });
  value(
    await tasks.updateTask(
      ui,
      series.id,
      { title: "Its own", occurrenceDate: "2027-03-20" },
      db(),
    ),
  );
  value(await tasks.updateTask(ui, series.id, { dueDate: "2027-03-15" }, db()));
  const back = value(await tasks.updateTask(ui, series.id, { dueDate: "2027-03-13" }, db()));

  expect(back).toMatchObject({ dueDate: "2027-03-13", skippedDates: ["2027-03-20"] });
  expect(await march("2027-03-13", "2027-03-27")).toEqual([
    "2027-03-13 open",
    "2027-03-20 open single",
    "2027-03-27 open",
  ]);
});

it("has a date again that was left out, if the series is put on it", async () => {
  const series = await weekly({ dueDate: "2027-03-13" });
  value(await tasks.skipOccurrence(ui, series.id, { occurrenceDate: "2027-03-20" }, db()));
  const moved = value(await tasks.updateTask(ui, series.id, { dueDate: "2027-03-20" }, db()));
  expect(moved).toMatchObject({ dueDate: "2027-03-20", skippedDates: [] });
});

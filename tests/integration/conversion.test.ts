// The one-time conversion of events, time blocks and chains of repeating tasks.
// The old data is written as the app before it did.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { listCalendarTasks } from "@/server/services/calendar";
import { listHistory } from "@/server/services/history";
import * as tasks from "@/server/services/tasks";
import { deleteTaskForGood, emptyTrash, listTrash } from "@/server/services/trash";
import { undoChange } from "@/server/services/undo";

import { ui, userId } from "./support/authors";
import { createTestDatabase, withClient } from "./support/database";
import { value } from "./support/services";

/** A database with the schema from before the conversion. */
async function oldDatabase() {
  const database = await createTestDatabase();
  const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
  try {
    cpSync("drizzle", before, { recursive: true });
    const journal = join(before, "meta", "_journal.json");
    const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
    const at = content.entries.findIndex((entry) => entry.tag === "0019_one_kind");
    content.entries = content.entries.slice(0, at);
    writeFileSync(journal, JSON.stringify(content));
    await withClient(database.url, async (client) => {
      await migrate(drizzle(client), { migrationsFolder: before });
    });
  } finally {
    rmSync(before, { recursive: true });
  }
  return database;
}

const id = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const text = (value: string | null) => (value === null ? "null" : `'${value}'`);

const task = (n: number, values: Record<string, string | number | null>) => {
  const all = { id: id(n), title: `Task ${n}`, position: n, ...values };
  return `insert into tasks (${Object.keys(all).join(", ")})
    values (${Object.values(all).map((v) => (typeof v === "number" ? v : text(v))).join(", ")})`;
};
const event = (n: number, values: Record<string, string | number | boolean | null>) => {
  const all = { id: id(n), title: `Event ${n}`, ...values };
  return `insert into events (calendar_id, ${Object.keys(all).join(", ")})
    select id, ${Object.values(all).map((v) => (typeof v === "string" ? text(v) : String(v))).join(", ")}
    from calendars limit 1`;
};
const timed = (start: string, end: string, zone = "Europe/Berlin") => ({
  all_day: false,
  starts_at: start,
  ends_at: end,
  timezone: zone,
});
const days = (start: string, end = start) => ({
  all_day: true,
  start_date: start,
  end_date: end,
});
const block = (n: number, taskId: number, start: string, end: string) =>
  `insert into time_blocks (id, task_id, starts_at, ends_at)
   values ('${id(n)}', '${id(taskId)}', '${start}', '${end}')`;

// All dates are far from now: the conversion takes the clock of the server.
const old = [
  `insert into users (id, username, password_hash, timezone, locale)
   values ('${userId}', 'demo', 'x', 'Europe/Berlin', 'en')`,
  `insert into projects (id, name, color, position) values ('${id(900)}', 'Home', '#b4483c', 1)`,
  `insert into tags (id, name) values ('${id(901)}', 'garden')`,

  // Events.
  event(1, { ...days("2020-05-01", "2020-05-03"), notes: "By train" }),
  event(2, timed("2090-06-01T14:00:00Z", "2090-06-01T15:30:00Z", "America/New_York")),
  event(3, timed("2090-06-01T21:00:00Z", "2090-06-02T01:00:00Z")),
  event(4, timed("2090-06-03T08:00:00Z", "2090-06-03T08:00:00Z")),
  event(5, timed("2090-06-04T08:00:00Z", "2090-06-20T08:00:00Z")),
  event(6, { ...days("2090-07-01"), deleted_at: "2020-01-01T00:00:00Z", notes: "n".repeat(20000) }),
  event(7, {
    ...timed("2020-01-06T08:00:00Z", "2020-01-06T09:00:00Z"),
    recurrence_rule: "FREQ=WEEKLY",
    version: 4,
  }),
  // Cancelled, moved and renamed, and completed occurrences of the series.
  `insert into event_exceptions (event_id, occurrence_date, cancelled)
   values ('${id(7)}', '2090-01-02', true)`,
  `insert into event_exceptions (event_id, occurrence_date, title, all_day, starts_at, ends_at,
     timezone)
   values ('${id(7)}', '2090-01-09', 'Moved', false, '2090-01-10T10:00:00Z',
     '2090-01-10T11:00:00Z', 'Europe/Berlin')`,
  `insert into event_completions (event_id, occurrence_date, completed_at)
   values ('${id(7)}', '2090-01-16', '2020-01-01T00:00:00Z')`,
  // Mondays early in Auckland are Sundays in Berlin.
  event(8, {
    ...timed("2090-01-01T20:00:00Z", "2090-01-01T21:00:00Z", "Pacific/Auckland"),
    recurrence_rule: "FREQ=WEEKLY;BYDAY=MO",
  }),
  `insert into event_exceptions (event_id, occurrence_date, title)
   values ('${id(8)}', '2090-01-09', 'Renamed there'), ('${id(8)}', '2090-01-16', 'Stays')`,
  event(9, { ...days("2020-01-01"), recurrence_rule: "FREQ=DAILY;COUNT=3" }),
  event(10, { ...days("2090-01-01"), recurrence_rule: "FREQ=HOURLY" }),
  event(11, timed("2090-08-01T08:00:00Z", "2090-08-01T09:00:00Z", "Mars/Olympus")),
  event(12, {
    ...days("2090-09-01"),
    recurrence_rule: "FREQ=WEEKLY",
    deleted_at: "2020-01-01T00:00:00Z",
  }),
  // New York changes its clocks at other days than Berlin: since 2019 in winter.
  event(13, {
    ...timed("2019-03-20T13:00:00Z", "2019-03-20T14:00:00Z", "America/New_York"),
    recurrence_rule: "FREQ=WEEKLY",
  }),
  // The 1st early in Auckland is the last day of a month in Berlin.
  event(14, {
    ...timed("2089-12-31T20:00:00Z", "2089-12-31T21:00:00Z", "Pacific/Auckland"),
    recurrence_rule: "FREQ=MONTHLY",
  }),
  // Its next date, renamed.
  `insert into event_exceptions (event_id, occurrence_date, title)
   values ('${id(14)}', '2090-01-01', 'Renamed next')`,
  event(15, { ...days("2020-01-06", "2099-01-01"), recurrence_rule: "FREQ=YEARLY;COUNT=1" }),
  `insert into event_completions (event_id, occurrence_date, completed_at)
   values ('${id(12)}', '2090-09-08', '2020-01-01T00:00:00Z')`,
  `insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
   values ('${id(990)}', 'ui', 'create', 'event', '${id(1)}', '{"title":"Event 1"}')`,

  // Time blocks. A past one and two to come: the next is the time of the task.
  task(100, { due_date: "2090-05-01", estimate_minutes: 20, project_id: id(900), notes: "Mine" }),
  `insert into task_tags values ('${id(100)}', '${id(901)}')`,
  block(101, 100, "2020-03-01T09:00:00Z", "2020-03-01T10:00:00Z"),
  block(102, 100, "2090-03-02T09:00:00Z", "2090-03-02T10:00:00Z"),
  block(103, 100, "2090-03-03T09:00:00Z", "2090-03-03T10:00:00Z"),
  // A subtask: its other blocks become siblings.
  task(110, {}),
  task(111, { parent_id: id(110) }),
  block(112, 111, "2090-03-04T09:00:00Z", "2090-03-04T10:00:00Z"),
  block(113, 111, "2090-03-05T09:00:00Z", "2090-03-05T10:00:00Z"),
  // A completed task: its blocks are subtasks.
  task(120, { status: "completed", completed_at: "2020-02-01T00:00:00Z" }),
  block(121, 120, "2090-03-06T09:00:00Z", "2090-03-06T10:00:00Z"),
  task(130, { deleted_at: "2020-02-01T00:00:00Z" }),
  block(131, 130, "2090-03-07T09:00:00Z", "2090-03-07T10:00:00Z"),
  block(132, 130, "2090-03-08T09:00:00Z", "2090-03-08T10:00:00Z"),

  // A chain of a repeating task, Mondays. Nobody did the one of 2089-01-17.
  task(200, {
    due_date: "2089-01-03",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-01-03",
    status: "completed",
    completed_at: "2089-01-03T10:00:00Z",
  }),
  task(201, {
    due_date: "2089-01-10",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-01-03",
    status: "completed",
    completed_at: "2089-01-10T10:00:00Z",
    previous_id: id(200),
  }),
  task(202, {
    due_date: "2089-01-24",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-01-03",
    previous_id: id(201),
  }),
  block(203, 202, "2089-01-24T09:00:00Z", "2089-01-24T10:00:00Z"),
  // Taken back by reopening: stays in the trash and is no series.
  task(210, {
    due_date: "2089-02-01",
    recurrence_rule: "FREQ=DAILY",
    recurrence_start: "2089-02-01",
  }),
  task(211, {
    due_date: "2089-02-02",
    recurrence_rule: "FREQ=DAILY",
    recurrence_start: "2089-02-01",
    previous_id: id(210),
    deleted_at: "2020-02-01T00:00:00Z",
    trashed_with: id(210),
  }),

  // Reopened after the user had trashed the next one: the open one stays the series.
  task(220, {
    due_date: "2089-03-07",
    recurrence_rule: "FREQ=MONTHLY",
    recurrence_start: "2089-03-07",
  }),
  task(221, {
    due_date: "2089-03-14",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-03-07",
    previous_id: id(220),
    deleted_at: "2020-02-01T00:00:00Z",
  }),
  // Two open ones of a chain with one rule: only the later one stays a series.
  task(230, {
    due_date: "2089-04-04",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-04-04",
  }),
  task(231, {
    due_date: "2089-04-11",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-04-04",
    previous_id: id(230),
  }),
  // With another rule both stay series.
  task(232, {
    due_date: "2089-06-06",
    recurrence_rule: "FREQ=MONTHLY",
    recurrence_start: "2089-06-06",
  }),
  task(233, {
    due_date: "2089-06-13",
    recurrence_rule: "FREQ=YEARLY",
    recurrence_start: "2089-06-13",
    previous_id: id(232),
  }),
  // Completed, with a block to come.
  task(240, { parent_id: id(110), status: "completed", completed_at: "2020-02-01T00:00:00Z" }),
  block(241, 240, "2090-04-01T09:00:00Z", "2090-04-01T10:00:00Z"),
  // A subtask of a series with two blocks.
  task(250, {
    due_date: "2089-05-02",
    recurrence_rule: "FREQ=WEEKLY",
    recurrence_start: "2089-05-02",
  }),
  task(251, { parent_id: id(250) }),
  block(252, 251, "2089-05-02T09:00:00Z", "2089-05-02T10:00:00Z"),
  block(253, 251, "2089-05-03T09:00:00Z", "2089-05-03T10:00:00Z"),

  // Changes from before, without the new columns: of a plain task and a series.
  task(300, { title: "New name" }),
  `insert into audit_log (change_id, actor, action, entity_type, entity_id, before, after)
   select '${id(991)}', 'ui', 'update', 'task', id,
     to_jsonb(tasks) || '{"title":"Old name"}', to_jsonb(tasks) from tasks where id = '${id(300)}'`,
  `insert into audit_log (change_id, actor, action, entity_type, entity_id, before, after)
   values ('${id(992)}', 'ui', 'complete', 'task', '${id(202)}',
     '{"status":"open","recurrenceRule":"FREQ=WEEKLY"}',
     '{"status":"completed","recurrenceRule":"FREQ=WEEKLY"}')`,
];

const row = (text: string, values: unknown[] = []) =>
  pool.query(text, values).then((result) => result.rows);
const byId = async (n: number) =>
  (await row(`${columns} where id = $1`, [id(n)]))[0] as Record<string, unknown>;
const where = async (condition: string) => row(`${columns} where ${condition} order by 2, 3, 4`);
const columns = `select id, title, due_date::text as due, due_time::text as time,
  last_date::text as last, estimate_minutes as minutes, status, notes, project_id, parent_id,
  series_id, occurrence_date::text as occurrence, skipped_dates::text[] as skipped,
  done_before::text as before, recurrence_rule as rule, recurrence_start::text as start,
  deleted_at is not null as trashed, trashed_with, version from tasks`;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: Database;

beforeAll(async () => {
  database = await oldDatabase();
  await withClient(database.url, async (client) => {
    for (const statement of old) await client.query(statement);
  });
  await migrateDatabase(database.url);
  pool = new Pool({ connectionString: database.url });
  pool.on("error", () => {});
  db = drizzle(pool, { schema, casing: "snake_case" });
});
afterAll(async () => {
  await pool?.end();
  await database?.drop();
});

describe("events", () => {
  it("become tasks with their ID, whole days up to the last one", async () => {
    expect(await byId(1)).toMatchObject({
      due: "2020-05-01",
      last: "2020-05-03",
      time: null,
      status: "completed",
      notes: "By train",
    });
  });

  it("get local times, and name another zone", async () => {
    expect(await byId(2)).toMatchObject({
      due: "2090-06-01",
      time: "16:00:00",
      minutes: 90,
      status: "open",
      notes: "Time zone of the event: America/New_York",
    });
    expect(await byId(3)).toMatchObject({ due: "2090-06-01", time: "23:00:00", minutes: 240 });
    expect(await byId(4)).toMatchObject({ time: "10:00:00", minutes: null });
    expect(await byId(5)).toMatchObject({ minutes: 10_000 });
    expect((await byId(5)).notes).toContain("The event ended: 20 June 2090, 10:00");
    expect(await byId(11)).toMatchObject({ time: "10:00:00" });
    expect((await byId(11)).notes).toContain("Mars/Olympus");
  });

  it("keep the trash and long notes", async () => {
    expect(await byId(6)).toMatchObject({ trashed: true, notes: "n".repeat(20000) });
  });

  it("with a rule become a series, changed and completed dates tasks of their own", async () => {
    expect(await byId(7)).toMatchObject({
      rule: "FREQ=WEEKLY",
      start: "2020-01-06",
      time: "09:00:00",
      minutes: 60,
      version: 4,
      status: "open",
      skipped: ["2090-01-02", "2090-01-09", "2090-01-16"],
    });
    // Past occurrences count as completed from the day of the conversion.
    const [{ today }] = (await row("select current_date::text as today")) as [{ today: string }];
    expect(Math.abs(Date.parse(String((await byId(7)).before)) - Date.parse(today))).toBeLessThan(
      2 * 86_400_000,
    );
    expect(await where(`series_id = '${id(7)}'`)).toMatchObject([
      { title: "Event 7", due: "2090-01-16", status: "completed", occurrence: "2090-01-16" },
      { title: "Moved", due: "2090-01-10", time: "11:00:00", occurrence: "2090-01-09" },
    ]);
  });

  it("shift the weekdays of a series of another zone", async () => {
    expect(await byId(8)).toMatchObject({
      start: "2090-01-01",
      due: "2090-01-01",
      time: "21:00:00",
      rule: "FREQ=WEEKLY;BYDAY=SU",
    });
  });

  it("complete a series that is over, and keep a rule that cannot be calculated", async () => {
    expect(await byId(9)).toMatchObject({ status: "completed", due: "2020-01-03" });
    expect(await byId(10)).toMatchObject({ rule: "FREQ=HOURLY", due: "2090-01-01", before: null });
  });

  it("in the trash come back with their dates", async () => {
    expect(await where(`series_id = '${id(12)}'`)).toMatchObject([
      { trashed: true, trashed_with: id(12), status: "completed" },
    ]);
  });
});

describe("time blocks", () => {
  it("give the task the next one as its time and make the others subtasks", async () => {
    expect(await byId(100)).toMatchObject({
      due: "2090-03-02",
      time: "10:00:00",
      minutes: 60,
      notes: "Mine\n\nWas due: 1 May 2090\nEstimated time was: 20 minutes",
    });
    expect(await where(`parent_id = '${id(100)}'`)).toMatchObject([
      { due: "2020-03-01", status: "completed", project_id: id(900), title: "Task 100" },
      { due: "2090-03-03", status: "open" },
    ]);
    expect(await row("select count(*)::int as n from task_tags")).toEqual([{ n: 3 }]);
  });

  it("of a subtask make siblings", async () => {
    expect(await where(`parent_id = '${id(110)}' and title = 'Task 111'`)).toMatchObject([
      { due: "2090-03-04" },
      { due: "2090-03-05" },
    ]);
  });

  it("of a completed task are completed, of a trashed one trashed", async () => {
    expect(await where(`parent_id = '${id(120)}'`)).toMatchObject([
      { due: "2090-03-06", status: "completed" },
    ]);
    expect(await byId(130)).toMatchObject({ due: "2090-03-07", trashed: true });
    expect(await where(`parent_id = '${id(130)}'`)).toMatchObject([
      { due: "2090-03-08", trashed: true, trashed_with: id(130) },
    ]);
  });

  it("of a series are tasks of their own", async () => {
    expect(await where("title = 'Task 202' and id <> '" + id(202) + "'")).toMatchObject([
      { due: "2089-01-24", time: "10:00:00", parent_id: null, rule: null },
    ]);
  });
});

describe("repeating tasks", () => {
  it("keep one series, with the completed ones as its dates", async () => {
    expect(await byId(202)).toMatchObject({
      rule: "FREQ=WEEKLY",
      start: "2089-01-24",
      due: "2089-01-24",
      skipped: [],
    });
    expect(await where(`series_id = '${id(202)}'`)).toMatchObject([
      { occurrence: "2089-01-03", status: "completed", rule: null },
      { occurrence: "2089-01-10", status: "completed", rule: null },
    ]);
  });

  it("make no series of a taken back one", async () => {
    expect(await byId(211)).toMatchObject({ rule: null, trashed: true });
    expect(await byId(210)).toMatchObject({ rule: "FREQ=DAILY", series_id: null });
  });
});

describe("mixes that keep their open series", () => {
  it("of a chain with a trashed last one, and with two open ones", async () => {
    expect(await byId(220)).toMatchObject({ rule: "FREQ=MONTHLY", trashed: false });
    expect(await byId(221)).toMatchObject({ rule: null, series_id: null, trashed: true });
    expect(await byId(230)).toMatchObject({
      rule: null,
      series_id: id(231),
      occurrence: "2089-04-04",
      status: "open",
    });
    expect(await byId(231)).toMatchObject({ rule: "FREQ=WEEKLY", series_id: null });
    expect(await byId(232)).toMatchObject({ rule: "FREQ=MONTHLY", skipped: [] });
    expect(await byId(233)).toMatchObject({ rule: "FREQ=YEARLY", series_id: null });
    const range = { from: "2089-04-01", to: "2089-04-30" };
    const shown = value(await listCalendarTasks(ui, range, db))
      .filter((task) => /^Task 23[01]$/.test(task.title))
      .map((task) => `${task.date} ${task.title}`);
    expect(shown).toEqual([
      "2089-04-04 Task 230",
      "2089-04-11 Task 231",
      "2089-04-18 Task 231",
      "2089-04-25 Task 231",
    ]);
  });

  it("of blocks: none of a completed task is open, none of a series a sibling", async () => {
    expect(await where("title = 'Task 240' and id <> '" + id(240) + "'")).toMatchObject([
      { due: "2090-04-01", status: "completed", parent_id: id(110) },
    ]);
    expect(await where("title = 'Task 251' and id <> '" + id(251) + "'")).toMatchObject([
      { due: "2089-05-03", parent_id: null },
    ]);
  });

  it("of zones: the time of the next date, and no extra date at the end of a month", async () => {
    // Whichever of the two clocks have changed today.
    const next = await row(
      `select ((d::date + time '09:00') at time zone 'America/New_York'
         at time zone 'Europe/Berlin')::time::text as time
       from generate_series(date '2019-03-20', current_date + 7, interval '7 days') s(d)
       where d::date >= (now() at time zone 'America/New_York')::date order by d limit 1`,
    );
    expect((await byId(13)).time).toBe(next[0]!.time);
    expect(await byId(14)).toMatchObject({ rule: "FREQ=MONTHLY", start: "2090-01-01" });
    expect((await byId(14)).notes).toContain(
      "Day and time can be off: the series is meant in the time zone Pacific/Auckland, " +
        "next date there: 1 February 2090, 09:00",
    );
    // Its first date, renamed, and the next one are on their real days.
    expect(await where(`series_id = '${id(14)}'`)).toMatchObject([
      { title: "Event 14", due: "2090-01-31", occurrence: "2090-02-01", status: "open" },
      { title: "Renamed next", due: "2089-12-31", time: "21:00:00", occurrence: "2090-01-01" },
    ]);
  });

  it("of whole days: an occurrence that still runs is open", async () => {
    expect(await byId(15)).toMatchObject({ status: "open", due: "2020-01-06" });
  });
});

describe("afterwards", () => {
  it("shows every converted entry once, and reads them through the services", async () => {
    const entries = value(
      await listCalendarTasks(ui, { from: "2090-01-01", to: "2090-01-31" }, db),
    );
    const own = entries.filter((entry) => entry.title === "Event 7" || entry.title === "Moved");
    expect(own.map((entry) => entry.date)).toEqual(["2090-01-10", "2090-01-16", "2090-01-23", "2090-01-30"]);
    // The trashed events are there as tasks only.
    const trash = value(await listTrash(ui, {}, db));
    expect(trash.entries.filter((entry) => entry.title === "Event 6")).toMatchObject([
      { kind: "task" },
    ]);
  });

  it("does not undo a change of an event from before, and says why", async () => {
    const history = value(await listHistory(ui, {}, db));
    const possible = (change: string) =>
      history.entries.find((entry) => entry.changeId === change)!.undo;
    expect(possible(id(990))).toMatchObject({ possible: false, reason: "converted" });
    expect(possible(id(992))).toMatchObject({ possible: false, reason: "converted" });
    for (const change of [id(990), id(992)]) {
      expect(await undoChange(ui, change, db)).toMatchObject({
        status: "refused",
        reason: "converted",
      });
    }
  });

  it("undoes a change of a plain task from before", async () => {
    expect(await undoChange(ui, id(991), db)).toMatchObject({ status: "ok" });
    expect(await byId(300)).toMatchObject({ title: "Old name", skipped: [], last: null });
  });

  it("runs once, also if the program runs again", async () => {
    const before = await row("select * from tasks order by id");
    await Promise.all([migrateDatabase(database.url), migrateDatabase(database.url)]);
    expect(await row("select * from tasks order by id")).toEqual(before);
  });

  it("deletes the content of the old event with the task", async () => {
    value(await emptyTrash(ui, { mark: value(await listTrash(ui, {}, db)).mark }, db));
    expect(await row("select 1 from events where id = $1", [id(6)])).toEqual([]);
    expect(await row("select 1 from events where id = $1", [id(1)])).toHaveLength(1);
  });

  it("deletes a changed date also from what the conversion kept", async () => {
    const [moved] = await where("title = 'Moved'");
    value(await tasks.trashTask(ui, moved!.id as string, {}, db));
    const mark = value(await listTrash(ui, {}, db)).entries.find((e) => e.id === moved!.id)!.mark;
    value(await deleteTaskForGood(ui, moved!.id as string, { mark }, db));
    expect(
      await row(
        `select 1 from event_exceptions where event_id = $1 and occurrence_date = '2090-01-09'`,
        [id(7)],
      ),
    ).toEqual([]);
  });

  it("finds the date of a series of another zone, and leaves the others", async () => {
    const [renamed] = await where("title = 'Renamed there'");
    expect(renamed).toMatchObject({ occurrence: "2090-01-08" });
    value(await tasks.trashTask(ui, renamed!.id as string, {}, db));
    const mark = value(await listTrash(ui, {}, db)).entries.find((e) => e.id === renamed!.id)!.mark;
    value(await deleteTaskForGood(ui, renamed!.id as string, { mark }, db));
    expect(await row("select title from event_exceptions where event_id = $1", [id(8)])).toEqual([
      { title: "Stays" },
    ]);
  });

  it.each(["events", "event_exceptions", "event_completions", "time_blocks"])(
    "refuses what the app of before would write to %s",
    async (table) => {
      // Every column keeps its value, which is a write all the same.
      const write = {
        events: "update events set title = title",
        event_exceptions: "update event_exceptions set title = title",
        event_completions: "update event_completions set event_id = event_id",
        time_blocks: "update time_blocks set task_id = task_id",
      }[table]!;
      await expect(row(write)).rejects.toThrow(`${table} is not used any more`);
      await expect(row(`insert into ${table} select * from ${table}`)).rejects.toThrow(
        `${table} is not used any more`,
      );
      // Deleting stays possible, for what is deleted for good.
      await row(`delete from ${table} where false`);
    },
  );

  it("deletes by the date that the conversion stored, whatever changed since", async () => {
    await row("update users set timezone = 'Asia/Tokyo'");
    const series = value(await tasks.getTask(ui, id(14), db));
    const input = { restartSeries: true, expectedVersion: series.version };
    value(await tasks.updateTask(ui, id(14), input, db));
    const [renamed] = await where("title = 'Renamed next'");
    value(await tasks.trashTask(ui, renamed!.id as string, {}, db));
    const mark = value(await listTrash(ui, {}, db)).entries.find((e) => e.id === renamed!.id)!.mark;
    value(await deleteTaskForGood(ui, renamed!.id as string, { mark }, db));
    expect(await row("select 1 from event_exceptions where event_id = $1", [id(14)])).toEqual([]);
    await row("update users set timezone = 'Europe/Berlin'");
  });

  it("changes a converted task as any other", async () => {
    const found = value(await tasks.getTask(ui, id(2), db));
    const input = { title: "Call", expectedVersion: found.version };
    expect(value(await tasks.updateTask(ui, id(2), input, db))).toMatchObject({ title: "Call" });
  });
});

describe("a conversion that fails", () => {
  it("changes nothing, says nothing of the content, and runs again", async () => {
    const broken = await oldDatabase();
    try {
      await withClient(broken.url, async (client) => {
        await client.query(old[0]!);
        await client.query(event(1, { ...days("2090-01-01"), notes: "secret words" }));
        // Stops the conversion in the middle.
        await client.query(
          `create function stop() returns trigger language plpgsql as
             $$ begin raise exception '%', new.notes; end $$;
           create trigger stop before insert on tasks for each row execute function stop()`,
        );
      });
      const failure = await migrateDatabase(broken.url).catch((error: Error) => error);
      expect(failure).toMatchObject({ message: "Data conversion failed (P0001)." });
      expect((failure as Error).cause).toBeUndefined();
      await withClient(broken.url, async (client) => {
        expect((await client.query("select 1 from data_conversions")).rowCount).toBe(0);
        expect((await client.query("select 1 from tasks")).rowCount).toBe(0);
        await client.query("drop trigger stop on tasks");
      });
      await migrateDatabase(broken.url);
      await withClient(broken.url, async (client) => {
        expect((await client.query("select 1 from tasks")).rowCount).toBe(1);
      });
    } finally {
      await broken.drop();
    }
  });

  it("changes nothing if a changed date would be lost", async () => {
    const broken = await oldDatabase();
    try {
      await withClient(broken.url, async (client) => {
        await client.query(old[0]!);
        await client.query(event(7, { ...days("2090-01-01"), recurrence_rule: "FREQ=WEEKLY" }));
        await client.query(
          `insert into event_completions (event_id, occurrence_date, completed_at)
           values ('${id(7)}', '2090-01-08', now())`,
        );
        // The task of the date gets lost.
        await client.query(
          `create function lose() returns trigger language plpgsql as
             $$ begin new.series_id := null; new.occurrence_date := null; return new; end $$;
           create trigger lose before insert on tasks for each row execute function lose()`,
        );
      });
      await expect(migrateDatabase(broken.url)).rejects.toThrow(/1 series have other dates/);
      await withClient(broken.url, async (client) => {
        expect((await client.query("select 1 from tasks")).rowCount).toBe(0);
      });
    } finally {
      await broken.drop();
    }
  });

  it("only sets the marker in an empty database", async () => {
    const empty = await createTestDatabase();
    try {
      await migrateDatabase(empty.url);
      await withClient(empty.url, async (client) => {
        const found = await client.query("select name, last_seq::int as seq from data_conversions");
        expect(found.rows).toEqual([{ name: "one_kind", seq: 0 }]);
      });
    } finally {
      await empty.drop();
    }
  });
});

// The MCP tools that read the day, the calendar, free time and the timer
// (M-MCP-01), with a real client and a real database.
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { readCalendarSnapshot } from "@/features/calendar/snapshot";
import { readSnapshot } from "@/features/tasks/snapshot";
import { todayList } from "@/features/tasks/types";
import { today } from "@/lib/due-date";
import { addDays } from "@/lib/recurrence/dates";
import { todayRows } from "@/lib/today";
import * as events from "@/server/services/events";
import * as focus from "@/server/services/focus";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";

import { openMcp } from "./support/mcp";
import { value } from "./support/services";

const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

let mcp: Awaited<ReturnType<typeof openMcp>>;
let client: Client;

beforeAll(async () => {
  mcp = await openMcp();
  app.database = mcp.db;
});

afterAll(async () => {
  await mcp?.close();
});

beforeEach(async () => {
  await mcp.pool.query(
    "truncate audit_log, focus_sessions, time_blocks, events, task_tags, tags, tasks, projects, api_tokens cascade",
  );
  await mcp.pool.query("update users set timezone = 'Europe/Berlin'");
  client = await mcp.connect((await mcp.createToken("read")).token);
});

afterEach(async () => {
  await mcp.disconnect();
});

/** The answer of a tool that succeeds. */
async function call<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as T;
}

async function refusal(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  return (result.content as { text: string }[])[0]!.text;
}

const task = async (input: Record<string, unknown>) =>
  value(await tasks.createTask(mcp.ui, input, mcp.db));
const event = async (input: Record<string, unknown>) =>
  value(await events.createEvent(mcp.ui, input, mcp.db));
const plan = async (taskId: string, start: string, minutes = 60) =>
  value(await blocks.createBlock(mcp.ui, { taskId, start, minutes }, mcp.db));
const complete = async (id: string) => value(await tasks.completeTask(mcp.ui, id, {}, mcp.db));

type Overview = {
  isToday: boolean;
  entries: { kind: string; title: string }[];
  openTasks: { id: string; title: string; overdue: boolean; parent?: { title: string } }[];
  completedTasks?: { id: string; title: string }[];
  totals: Record<string, number>;
  note?: string;
  focus: { seconds: number; session?: { taskTitle: string } | null };
};
const titles = (list: { title: string }[] = []) => list.map(({ title }) => title);

/** A completed focus session of 10 minutes that started at this instant. */
async function focused(startedAt: Date) {
  await mcp.pool.query(
    `insert into focus_sessions (kind, status, planned_seconds, started_at, ended_at)
     values ('focus', 'completed', 600, $1, $2)`,
    [startedAt, new Date(startedAt.getTime() + 600_000)],
  );
}

/**
 * Puts the user in a zone where it is about noon now, so that the day does not
 * change while a test runs. The sign of these names is the other way round.
 */
async function atNoon() {
  const hours = new Date().getUTCHours() - 12;
  const zone = `Etc/GMT${hours < 0 ? "" : "+"}${hours}`;
  await mcp.pool.query("update users set timezone = $1", [zone]);
  return { zone, date: today(new Date(), zone) };
}

describe("get_day_overview", () => {
  it("has for today what the Today view lists, in its order", async () => {
    const { zone, date } = await atNoon();
    const garden = value(await projects.createProject(mcp.ui, { name: "Garden" }, mcp.db));
    await task({ title: "Overdue", dueDate: "2020-05-01", projectId: garden.id });
    await task({ title: "Due today", dueDate: date, priority: "high" });
    const planned = await task({ title: "Planned" });
    // Over the whole day, so that it has not ended whenever this runs.
    await plan(planned.id, `${date}T00:00`, 1439);
    const parent = await task({ title: "Parent" });
    await task({ title: "Due part", parentId: parent.id, dueDate: date });
    await task({ title: "Later", dueDate: addDays(date, 3)! });
    await complete((await task({ title: "Done" })).id);
    await event({ title: "Holiday", startDate: date, endDate: date });
    await event({ title: "Meeting", start: `${date}T10:00`, end: `${date}T11:00` });
    await focused(new Date());

    const found = await call<Overview>("get_day_overview");

    const now = new Date();
    const snapshot = await readSnapshot(mcp.session, [todayList]);
    const calendar = await readCalendarSnapshot(mcp.session, { from: date, to: date });
    const rows = todayRows(snapshot.lists[todayList]!, calendar.blocks!, {
      now,
      timeZone: zone,
    });
    expect(found.openTasks.map(({ id }) => id)).toEqual(rows.open.map((row) => row.task.id));
    expect(found.completedTasks!.map(({ id }) => id)).toEqual(rows.done.map((row) => row.task.id));

    expect(found).toMatchObject({
      date,
      isToday: true,
      timeZone: zone,
      totals: { entries: 3, openTasks: 4, completedTasks: 1 },
      focus: { seconds: 600, session: null },
    });
    expect(found).not.toHaveProperty("note");
    expect(titles(found.entries)).toEqual(["Holiday", "Planned", "Meeting"]);
    expect(found.openTasks[0]).toMatchObject({
      title: "Overdue",
      overdue: true,
      project: { id: garden.id, name: "Garden" },
    });
    expect(titles(found.openTasks).sort()).toEqual(["Due part", "Due today", "Overdue", "Planned"]);
    expect(found.openTasks.find(({ title }) => title === "Due part")!.parent).toMatchObject({
      title: "Parent",
    });
    expect(titles(found.completedTasks)).toEqual(["Done"]);
  });

  it("has for another date what is due and planned on it", async () => {
    await task({ title: "Overdue then", dueDate: "2031-05-01" });
    await task({ title: "Due then", dueDate: "2031-05-05", dueTime: "09:00" });
    const planned = await task({ title: "Planned then" });
    await plan(planned.id, "2031-05-05T14:00");
    await focused(new Date("2031-05-05T06:00:00Z"));
    await focused(new Date("2031-05-06T06:00:00Z"));

    const found = await call<Overview>("get_day_overview", { date: "2031-05-05" });

    expect(found).toMatchObject({
      isToday: false,
      openTasks: [{ title: "Due then", dueTime: "09:00", overdue: false, project: null }],
      entries: [{ kind: "time_block", title: "Planned then" }],
      totals: { entries: 1, openTasks: 1 },
      focus: { seconds: 600 },
    });
    expect(found).not.toHaveProperty("completedTasks");
    expect(found.focus).not.toHaveProperty("session");
    expect(await refusal("get_day_overview", { date: "tomorrow" })).toBe(
      "Invalid input. Check: date.",
    );
  });

  it("has the running timer of today", async () => {
    await atNoon();
    const work = await task({ title: "Write report" });
    await focus.startFocus(mcp.ui, { kind: "focus", taskId: work.id }, mcp.db);

    const found = await call<Overview>("get_day_overview");

    expect(found.focus).toMatchObject({
      seconds: 0,
      session: { status: "running", taskId: work.id, taskTitle: "Write report" },
    });
  });

  it("names the parent of a subtask that is due on another date", async () => {
    const parent = await task({ title: "Parent" });
    await task({ title: "Part", parentId: parent.id, dueDate: "2031-05-05" });

    const found = await call<Overview>("get_day_overview", { date: "2031-05-05" });

    expect(found.openTasks).toEqual([
      expect.objectContaining({ title: "Part", parent: { id: parent.id, title: "Parent" } }),
    ]);
  });

  const manyTasks = async (count: number, input: Record<string, unknown>) => {
    const made = [];
    for (let n = 0; n < count; n++) made.push(await task({ title: `Task ${n}`, ...input }));
    return made;
  };

  it("says how to get the rest of another date", async () => {
    const date = "2031-05-05";
    await manyTasks(51, { dueDate: date });
    for (let n = 0; n < 101; n++) {
      await event({ title: `Event ${n}`, startDate: date, endDate: date });
    }

    const found = await call<Overview>("get_day_overview", { date });

    expect(found.entries).toHaveLength(100);
    expect(found.openTasks).toHaveLength(50);
    expect(found.totals).toEqual({ entries: 101, openTasks: 51 });
    expect(found.note).toBe(
      "Not everything is here. " +
        "For all entries call list_events with `from` and `to` = 2031-05-05. " +
        "For all tasks due on this day call search_tasks with `dueFrom` and `dueTo` = 2031-05-05.",
    );
  });

  it("says how to get the rest of today", async () => {
    const { date } = await atNoon();
    await manyTasks(51, { dueDate: date });
    for (const done of await manyTasks(31, {})) await complete(done.id);

    const found = await call<Overview>("get_day_overview");

    expect(found.completedTasks).toHaveLength(30);
    expect(found.totals).toEqual({ entries: 0, openTasks: 51, completedTasks: 31 });
    expect(found.note).toBe(
      "Not everything is here. " +
        `For open tasks that are overdue or due today call search_tasks with \`dueTo\` = ${date}. ` +
        "Those that are only planned today have time blocks: see `taskId` in " +
        `list_events with \`from\` and \`to\` = ${date}. ` +
        "The tasks completed today cannot be listed exactly: search_tasks with `status` " +
        "completed has all completed tasks, also those of other days.",
    );
  });

  it("says how many subtasks it leaves out", async () => {
    const { date } = await atNoon();
    const parent = await task({ title: "Parent", dueDate: date });
    await manyTasks(21, { parentId: parent.id });

    const found = await call<Overview>("get_day_overview");

    expect(found.openTasks).toEqual([
      expect.objectContaining({ title: "Parent", moreSubtasks: 1 }),
    ]);
    expect(found.openTasks[0]).toHaveProperty("subtasks.length", 20);
    expect(found.note).toBe(
      "Not everything is here. For all subtasks of a task call get_task with its ID.",
    );
  });
});

describe("list_events", () => {
  it("lists events and blocks in order, with occurrences as in the calendar", async () => {
    const series = await event({
      title: "Standup",
      start: "2031-03-24T09:00",
      end: "2031-03-24T09:15",
      recurrenceRule: "FREQ=WEEKLY",
    });
    value(
      await events.updateOccurrence(
        mcp.ui,
        series.id,
        "2031-03-31",
        { title: "Standup, later", start: "2031-04-01T11:00", end: "2031-04-01T11:15" },
        mcp.db,
      ),
    );
    value(await events.cancelOccurrence(mcp.ui, series.id, "2031-04-07", {}, mcp.db));
    const trip = await event({
      title: "Trip",
      notes: "🌱".repeat(250),
      startDate: "2031-03-23",
      endDate: "2031-03-25",
    });
    const work = await task({ title: "Write report" });
    const block = await plan(work.id, "2031-04-01T08:00", 30);
    await complete(work.id);
    const gone = await event({ title: "Gone", startDate: "2031-03-24", endDate: "2031-03-24" });
    value(await events.trashEvent(mcp.ui, gone.id, {}, mcp.db));

    const range = { from: "2031-03-24", to: "2031-04-14" };
    const found = await call<{ entries: Record<string, unknown>[] }>("list_events", range);

    const occurrence = { kind: "event", id: series.id, allDay: false, repeats: true };
    expect(found).toMatchObject({ total: 5, nextOffset: null, timeZone: "Europe/Berlin" });
    expect(found.entries).toEqual([
      {
        kind: "event",
        id: trip.id,
        title: "Trip",
        allDay: true,
        start: "2031-03-23",
        end: "2031-03-25",
        version: trip.version,
        completed: false,
        repeats: false,
        notes: `${"🌱".repeat(200)}…`,
        notesTruncated: true,
      },
      {
        ...occurrence,
        title: "Standup",
        // Before the change of the clock, and after it below.
        start: "2031-03-24T09:00:00+01:00",
        end: "2031-03-24T09:15:00+01:00",
        version: expect.any(Number),
        occurrenceDate: "2031-03-24",
        changed: false,
        completed: false,
      },
      {
        kind: "time_block",
        id: block.id,
        title: "Write report",
        allDay: false,
        start: "2031-04-01T08:00:00+02:00",
        end: "2031-04-01T08:30:00+02:00",
        version: block.version,
        taskId: work.id,
        taskCompleted: true,
      },
      expect.objectContaining({
        ...occurrence,
        title: "Standup, later",
        start: "2031-04-01T11:00:00+02:00",
        occurrenceDate: "2031-03-31",
        changed: true,
      }),
      expect.objectContaining({
        start: "2031-04-14T09:00:00+02:00",
        occurrenceDate: "2031-04-14",
      }),
    ]);

    const page = await call("list_events", { ...range, limit: 2, offset: 2 });
    expect(page).toMatchObject({ total: 5, nextOffset: 4, note: expect.stringContaining("4") });
    expect(page.entries).toEqual(found.entries.slice(2, 4));
  });

  it("says to ask for fewer days if there are too many entries", async () => {
    await mcp.pool.query(`insert into events (calendar_id, title, all_day, start_date, end_date)
      select (select id from calendars limit 1), 'Demo', true, '2031-05-05', '2031-05-05'
      from generate_series(1, ${events.maxListedEntries + 1})`);

    expect(await refusal("list_events", { from: "2031-05-05", to: "2031-05-05" })).toBe(
      "Too many entries. Ask for fewer days.",
    );
  });

  it("takes at most 100 days", async () => {
    await call("list_events", { from: "2031-01-01", to: "2031-04-10" });
    expect(await refusal("list_events", { from: "2031-01-01", to: "2031-04-11" })).toBe(
      "Invalid input. Check: to.",
    );
  });
});

describe("find_free_slots", () => {
  type Free = {
    slots: { start: string; end: string; minutes: number }[];
    total: number;
    note?: string;
    allDayEvents: { date: string; events: { title: string }[] }[];
  };
  const times = ({ slots }: Free) =>
    slots.map(({ start, end }) => `${start.slice(5, 16)} ${end.slice(11, 16)}`);

  it("leaves out events and blocks, and names all-day events", async () => {
    // A Friday to a Monday.
    const range = { from: "2031-05-02", to: "2031-05-05" };
    await event({ title: "Night shift", start: "2031-05-01T22:00", end: "2031-05-02T09:00" });
    await event({
      title: "Daily",
      start: "2031-05-02T12:00",
      end: "2031-05-02T13:00",
      recurrenceRule: "FREQ=DAILY;COUNT=2",
    });
    const holiday = await event({ title: "Holiday", startDate: "2031-05-03", endDate: "2031-05-04" });
    const work = await task({ title: "Planned" });
    await plan(work.id, "2031-05-02T12:30", 90);
    await complete(work.id);

    const found = await call<Free>("find_free_slots", range);

    expect(times(found)).toEqual([
      "05-02T09:00 12:00",
      "05-02T14:00 18:00",
      "05-03T08:00 12:00",
      "05-03T13:00 18:00",
      "05-04T08:00 18:00",
      "05-05T08:00 18:00",
    ]);
    expect(found.slots[0]).toEqual({
      start: "2031-05-02T09:00:00+02:00",
      end: "2031-05-02T12:00:00+02:00",
      minutes: 180,
    });
    const named = { events: [{ id: holiday.id, title: "Holiday" }] };
    expect(found.allDayEvents).toEqual([
      { date: "2031-05-03", ...named },
      { date: "2031-05-04", ...named },
    ]);

    const narrowed = await call<Free>("find_free_slots", {
      ...range,
      weekdays: ["fri", "mon"],
      workStart: "09:00",
      workEnd: "14:00",
      minMinutes: 120,
      limit: 1,
    });
    expect(times(narrowed)).toEqual(["05-02T09:00 12:00"]);
    expect(narrowed).toMatchObject({ total: 2, allDayEvents: [] });
    expect(narrowed.note).toContain("limit");
  });

  it("uses the zone of the user, and has nothing in the past", async () => {
    await mcp.pool.query("update users set timezone = 'Asia/Kathmandu'");
    await event({ title: "Call", start: "2031-05-02T09:00", end: "2031-05-02T17:00" });

    const found = await call<Free>("find_free_slots", { from: "2031-05-02", to: "2031-05-02" });
    expect(found).toMatchObject({ timeZone: "Asia/Kathmandu" });
    expect(found.slots.map(({ start }) => start)).toEqual([
      "2031-05-02T08:00:00+05:45",
      "2031-05-02T17:00:00+05:45",
    ]);

    const past = await call<Free>("find_free_slots", { from: "2020-05-02", to: "2020-05-04" });
    expect(past).toMatchObject({ slots: [], total: 0, allDayEvents: [] });
  });

  it("says what to do about a range or hours that it refuses", async () => {
    const day = { from: "2031-05-02", to: "2031-05-02" };
    await call("find_free_slots", { from: "2031-05-01", to: "2031-05-31", workEnd: "24:00" });
    for (const [args, field] of [
      [{ to: "2031-06-02" }, "to"],
      [{ to: "2031-05-01" }, "to"],
      [{ workStart: "18:00" }, "workEnd"],
      [{ workStart: "24:00" }, "workStart"],
      [{ workEnd: "9:00" }, "workEnd"],
    ] as const) {
      expect(await refusal("find_free_slots", { ...day, ...args })).toContain(field);
    }
  });
});

describe("get_focus_status", () => {
  it("shows the running and the paused session, and none", async () => {
    const work = await task({ title: "Write report" });
    expect(await call("get_focus_status")).toMatchObject({
      session: null,
      rounds: 0,
      suggested: "focus",
      lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
      timeZone: "Europe/Berlin",
    });

    const started = value(
      await focus.startFocus(mcp.ui, { kind: "focus", taskId: work.id }, mcp.db) as Awaited<
        ReturnType<typeof focus.pauseFocus>
      >,
    );
    const running = await call<{ session: Record<string, unknown> }>("get_focus_status");
    expect(running.session).toMatchObject({
      id: started.id,
      kind: "focus",
      status: "running",
      taskId: work.id,
      taskTitle: "Write report",
      plannedSeconds: 1500,
      startedAt: expect.stringMatching(/T\d\d:\d\d:\d\d[+-]\d\d:00$/),
      endsAt: expect.any(String),
    });
    expect(running.session.remainingSeconds).toBeGreaterThan(1400);

    value(await focus.pauseFocus(mcp.ui, started.id, {}, mcp.db));
    expect(await call("get_focus_status")).toMatchObject({
      session: { status: "paused", endsAt: null },
    });
  });

  it("completes a session whose time is up, as the app does", async () => {
    await mcp.pool.query(
      `insert into focus_sessions (kind, status, planned_seconds, started_at)
       values ('focus', 'running', 600, now() - interval '11 minutes')`,
    );

    expect(await call("get_focus_status")).toMatchObject({
      session: null,
      rounds: 1,
      suggested: "short_break",
    });
    const { rows } = await mcp.pool.query("select status from focus_sessions");
    expect(rows).toEqual([{ status: "completed" }]);
  });
});

// The MCP tools that read the day, the calendar, free time and the timer
// (M-MCP-01), with a real client and a real database.
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { today } from "@/lib/due-date";
import { addDays } from "@/lib/recurrence/dates";
import { maxCalendarEntries } from "@/server/services/calendar";
import * as focus from "@/server/services/focus";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";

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
const complete = async (id: string) => value(await tasks.completeTask(mcp.ui, id, {}, mcp.db));

type Overview = {
  isToday: boolean;
  entries: { title: string }[];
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
  it("has for today the tasks of the day, what is due and what is done", async () => {
    const { zone, date } = await atNoon();
    const garden = value(await projects.createProject(mcp.ui, { name: "Garden" }, mcp.db));
    await task({ title: "Overdue", dueDate: "2020-05-01", projectId: garden.id });
    await task({ title: "Due today", dueDate: date, priority: "high" });
    await task({ title: "Meeting", dueDate: date, dueTime: "10:00", estimateMinutes: 60 });
    await task({ title: "Holiday", dueDate: addDays(date, -1)!, lastDate: addDays(date, 1)! });
    const parent = await task({ title: "Parent" });
    await task({ title: "Due part", parentId: parent.id, dueDate: date });
    await task({ title: "Later", dueDate: addDays(date, 3)! });
    await complete((await task({ title: "Done" })).id);
    await focused(new Date());

    const found = await call<Overview>("get_day_overview");

    expect(found).toMatchObject({
      date,
      isToday: true,
      timeZone: zone,
      totals: { openTasks: 5, completedTasks: 1 },
      focus: { seconds: 600, session: null },
    });
    expect(found).not.toHaveProperty("note");
    // By day, those without a time first.
    expect(found.entries[0]).toMatchObject({ title: "Holiday" });
    expect(found.entries.at(-1)).toMatchObject({ title: "Meeting" });
    expect(titles(found.entries).sort()).toEqual(["Due part", "Due today", "Holiday", "Meeting"]);
    expect(found.openTasks[0]).toMatchObject({
      title: "Overdue",
      overdue: true,
      project: { id: garden.id, name: "Garden" },
    });
    // Whole days that have started are to be done too, and not late.
    expect(titles(found.openTasks).sort()).toEqual(
      ["Due part", "Due today", "Holiday", "Meeting", "Overdue"],
    );
    expect(found.openTasks.find(({ title }) => title === "Due part")!.parent).toMatchObject({
      title: "Parent",
    });
    expect(titles(found.completedTasks)).toEqual(["Done"]);
  });

  it("has for another date only what has this day", async () => {
    await task({ title: "Overdue then", dueDate: "2031-05-01" });
    await task({ title: "Due then", dueDate: "2031-05-05", dueTime: "09:00" });
    await focused(new Date("2031-05-05T06:00:00Z"));
    await focused(new Date("2031-05-06T06:00:00Z"));

    const found = await call<Overview>("get_day_overview", { date: "2031-05-05" });

    expect(found).toMatchObject({
      isToday: false,
      entries: [{ title: "Due then", dueTime: "09:00", overdue: false, project: null }],
      totals: { entries: 1 },
      focus: { seconds: 600 },
    });
    expect(found).not.toHaveProperty("openTasks");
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

  const manyTasks = async (count: number, input: Record<string, unknown>) => {
    for (let n = 0; n < count; n++) await task({ title: `Task ${n}`, ...input });
  };

  it("says how to get the rest", async () => {
    const date = "2031-05-05";
    await manyTasks(101, { dueDate: date });

    const found = await call<Overview>("get_day_overview", { date });

    expect(found.entries).toHaveLength(100);
    expect(found.totals).toEqual({ entries: 101 });
    expect(found.note).toContain("list_calendar");
  });
});

describe("list_calendar", () => {
  it("lists tasks and the dates of a series, by day and time", async () => {
    const series = await task({
      title: "Standup",
      dueDate: "2031-03-24",
      dueTime: "09:00",
      estimateMinutes: 15,
      recurrenceRule: "FREQ=WEEKLY",
    });
    value(
      await tasks.skipOccurrence(mcp.ui, series.id, { occurrenceDate: "2031-04-07" }, mcp.db),
    );
    const trip = await task({
      title: "Trip",
      notes: "🌱".repeat(250),
      dueDate: "2031-03-23",
      lastDate: "2031-03-25",
    });
    const gone = await task({ title: "Gone", dueDate: "2031-03-24" });
    value(await tasks.trashTask(mcp.ui, gone.id, {}, mcp.db));

    const range = { from: "2031-03-24", to: "2031-04-14" };
    const found = await call<{ entries: Record<string, unknown>[] }>("list_calendar", range);

    expect(found).toMatchObject({ total: 4, nextOffset: null, timeZone: "Europe/Berlin" });
    expect(found.entries).toEqual([
      expect.objectContaining({
        id: trip.id,
        date: "2031-03-23",
        lastDate: "2031-03-25",
        dueTime: null,
        notes: `${"🌱".repeat(200)}…`,
        notesTruncated: true,
      }),
      // Before the change of the clock, and after it below.
      expect.objectContaining({
        id: series.id,
        start: "2031-03-24T09:00:00+01:00",
        end: "2031-03-24T09:15:00+01:00",
        occurrenceDate: "2031-03-24",
        repeats: true,
      }),
      expect.objectContaining({ start: "2031-03-31T09:00:00+02:00" }),
      expect.objectContaining({ occurrenceDate: "2031-04-14" }),
    ]);

    const page = await call("list_calendar", { ...range, limit: 2, offset: 1 });
    expect(page).toMatchObject({ total: 4, nextOffset: 3, note: expect.any(String) });
    expect(page.entries).toEqual(found.entries.slice(1, 3));
  });

  it("says to ask for fewer days if there are too many entries", async () => {
    await mcp.pool.query(`insert into tasks (title, due_date, position)
      select 'Demo', '2031-05-05', n from generate_series(1, ${maxCalendarEntries + 1}) n`);

    expect(await refusal("list_calendar", { from: "2031-05-05", to: "2031-05-05" })).toBe(
      "Too many entries. Ask for fewer days.",
    );
  });

  it("takes at most 100 days", async () => {
    await call("list_calendar", { from: "2031-01-01", to: "2031-04-10" });
    expect(await refusal("list_calendar", { from: "2031-01-01", to: "2031-04-11" })).toBe(
      "Invalid input. Check: to.",
    );
  });
});

describe("find_free_slots", () => {
  type Free = {
    slots: { start: string; end: string; minutes: number }[];
    total: number;
    note?: string;
    wholeDayTasks: { date: string; tasks: { id: string; title: string }[] }[];
  };
  const times = ({ slots }: Free) =>
    slots.map(({ start, end }) => `${start.slice(5, 16)} ${end.slice(11, 16)}`);

  const at = (title: string, start: string, estimateMinutes?: number) => {
    const [dueDate, dueTime] = start.split("T");
    return task({ title, dueDate, dueTime, estimateMinutes });
  };

  it("leaves out tasks with a time, and names those without", async () => {
    // A Friday to a Monday.
    const range = { from: "2031-05-02", to: "2031-05-05" };
    await at("Night shift", "2031-05-01T22:00", 660);
    await task({
      title: "Daily",
      dueDate: "2031-05-02",
      dueTime: "12:00",
      estimateMinutes: 60,
      recurrenceRule: "FREQ=DAILY;COUNT=2",
    });
    const holiday = await task({ title: "Holiday", dueDate: "2031-05-03", lastDate: "2031-05-04" });
    await complete((await at("Done", "2031-05-02T12:30", 90)).id);
    // Without a length it takes half an hour.
    await at("Call", "2031-05-05T09:00");

    const found = await call<Free>("find_free_slots", range);

    expect(times(found)).toEqual([
      "05-02T09:00 12:00",
      "05-02T14:00 18:00",
      "05-03T08:00 12:00",
      "05-03T13:00 18:00",
      "05-04T08:00 18:00",
      "05-05T08:00 09:00",
      "05-05T09:30 18:00",
    ]);
    expect(found.slots[0]).toEqual({
      start: "2031-05-02T09:00:00+02:00",
      end: "2031-05-02T12:00:00+02:00",
      minutes: 180,
    });
    const named = { tasks: [{ id: holiday.id, title: "Holiday" }] };
    expect(found.wholeDayTasks).toEqual([
      { date: "2031-05-03", ...named },
      { date: "2031-05-04", ...named },
    ]);

    const narrowed = await call<Free>("find_free_slots", {
      ...range,
      weekdays: ["fri"],
      workStart: "09:00",
      workEnd: "14:00",
      minMinutes: 120,
      limit: 1,
    });
    expect(times(narrowed)).toEqual(["05-02T09:00 12:00"]);
    expect(narrowed).toMatchObject({ total: 1, wholeDayTasks: [] });
  });

  it("uses the zone of the user, and has nothing in the past", async () => {
    await mcp.pool.query("update users set timezone = 'Asia/Kathmandu'");
    await at("Call", "2031-05-02T09:00", 480);

    const found = await call<Free>("find_free_slots", { from: "2031-05-02", to: "2031-05-02" });
    expect(found).toMatchObject({ timeZone: "Asia/Kathmandu" });
    expect(found.slots.map(({ start }) => start)).toEqual([
      "2031-05-02T08:00:00+05:45",
      "2031-05-02T17:00:00+05:45",
    ]);

    const past = await call<Free>("find_free_slots", { from: "2020-05-02", to: "2020-05-04" });
    expect(past).toMatchObject({ slots: [], total: 0, wholeDayTasks: [] });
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
